// The Camera and Video controls for the composer: a photo, or a short video with audio, on a deliberate click
// only. One combined component owns one state machine, so the two controls are mutually exclusive by construction.
// Each control opens an anchored card (role="dialog", not modal, so the below-slot status stays exposed), captures
// media, stops every track, and attaches through the composer's standard attachment path. Nothing is sent or
// submitted. Status lives in the composer's below slot, scoped per composer, as exactly one live region.

import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ComputerIcon, ErrorIcon, ImageIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import { useMobileAppHidden } from "./mobile.ts";
import { apizzaPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: apizzaPlugin.id("camera"), component: CaptureControls });
	composerPart(self, { slot: "below", part: apizzaPlugin.id("status"), component: StatusLine });
	self.contribute(Translations, messages.translations);
});

type Mode = "photo" | "video";
type Phase = "idle" | "requesting" | "preview" | "recording" | "finishing" | "review" | "error";
type Status = { readonly kind: "status" | "alert"; readonly text: string };
type ErrorKey =
	| "permissionBlocked"
	| "busy"
	| "noCamera"
	| "insecure"
	| "captureFailed"
	| "attachUnavailable"
	| "photoTooLarge"
	| "unsupported"
	| "tabHidden"
	| "cameraDisconnected"
	| "videoDisconnected"
	| "micDisconnected"
	| "cameraBlockedVideo"
	| "micBlocked"
	| "bothBlocked"
	| "videoBusy"
	| "noDevice"
	| "videoInsecure"
	| "videoUnsupported"
	| "recorderFailed"
	| "emptyClip"
	| "tooShort"
	| "videoTooLarge";

const MAX_BYTES = 25_000_000;
const MAX_EDGE = 1920;
const CAP_MS = 30_000;
const MIN_MS = 2_000;
const MILESTONE_MS = 20_000;
const MIME_CANDIDATES = [
	"video/webm;codecs=vp9,opus",
	"video/webm;codecs=vp8,opus",
	"video/webm",
	"video/mp4;codecs=avc1.42E01E,mp4a.40.2",
	"video/mp4",
] as const;

/** What a `getUserMedia` refusal means in the plugin's words (video-only path). */
function errorKeyOf(error: unknown): ErrorKey {
	const name = error instanceof DOMException || error instanceof Error ? error.name : "";
	switch (name) {
		case "NotAllowedError":
		case "SecurityError":
			return "permissionBlocked";
		case "NotReadableError":
		case "TrackStartError":
		case "AbortError":
			return "busy";
		case "NotFoundError":
		case "OverconstrainedError":
			return "noCamera";
		default:
			return "busy";
	}
}

/** What a video `getUserMedia` refusal means, apart from permission (which needs the Permissions API). */
function videoErrorKeyOf(error: unknown): ErrorKey {
	const name = error instanceof DOMException || error instanceof Error ? error.name : "";
	switch (name) {
		case "NotReadableError":
		case "TrackStartError":
		case "AbortError":
			return "videoBusy";
		case "NotFoundError":
		case "OverconstrainedError":
			return "noDevice";
		default:
			return "videoBusy";
	}
}

/** The first MediaRecorder mimeType this browser supports, in the agreed probing order. */
function probeMimeType(): string | undefined {
	if (typeof MediaRecorder === "undefined") return undefined;
	return MIME_CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported(candidate));
}

function fileNameOf(now: Date, kind: Mode, ext: string): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${kind}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${ext}`;
}

// --- Per-composer status store: one live region, scoped by the composer's `where` (workspace/session/conversation).

type StatusState = {
	readonly status: Status | undefined;
	readonly download: File | undefined;
	readonly downloadUrl: string | undefined;
	readonly downloadable: boolean;
};

const EMPTY: StatusState = { status: undefined, download: undefined, downloadUrl: undefined, downloadable: false };
const stores = new Map<string, StatusState>();
const listeners = new Map<string, Set<() => void>>();

function keyOf(where: ComposerButtonProps["where"]): string {
	return `${where.workspace}/${where.session ?? ""}/${where.conversation ?? ""}`;
}

function readStatus(key: string): StatusState {
	return stores.get(key) ?? EMPTY;
}

function writeStatus(key: string, next: Partial<StatusState>) {
	const previous = readStatus(key);
	const merged = { ...previous, ...next };
	if (previous.downloadUrl !== undefined && merged.downloadUrl !== previous.downloadUrl) {
		URL.revokeObjectURL(previous.downloadUrl);
	}
	stores.set(key, merged);
	for (const listener of listeners.get(key) ?? []) listener();
}

function useStatus(key: string): StatusState {
	return useSyncExternalStore(
		(onChange) => {
			const set = listeners.get(key) ?? new Set();
			set.add(onChange);
			listeners.set(key, set);
			return () => set.delete(onChange);
		},
		() => readStatus(key),
		() => EMPTY,
	);
}

function CaptureControls(props: ComposerButtonProps) {
	// The phone app has its own Photos picker; browser tabs keep the capture controls at every width.
	const hidden = useMobileAppHidden();
	return hidden ? null : <CaptureControlsEnabled {...props} />;
}

function CaptureControlsEnabled(props: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const key = keyOf(props.where);
	const cameraRef = useRef<HTMLButtonElement>(null);
	const videoRef = useRef<HTMLButtonElement>(null);
	const cardRef = useRef<HTMLDivElement>(null);
	const takeRef = useRef<HTMLButtonElement>(null);
	const startRef = useRef<HTMLButtonElement>(null);
	const attachRef = useRef<HTMLButtonElement>(null);
	const previewRef = useRef<HTMLVideoElement>(null);
	const reviewRef = useRef<HTMLVideoElement>(null);
	const streamRef = useRef<MediaStream | undefined>(undefined);
	const activeCamRef = useRef<string | undefined>(undefined);
	const activeMicRef = useRef<string | undefined>(undefined);
	const stoppedRef = useRef<WeakSet<MediaStream>>(new WeakSet());
	const cancelRef = useRef(false);
	const hiddenRef = useRef(false);
	const tokenRef = useRef(0);
	const recorderRef = useRef<MediaRecorder | undefined>(undefined);
	const chunksRef = useRef<Blob[]>([]);
	const startedAtRef = useRef(0);
	const intervalRef = useRef<number | undefined>(undefined);
	const firedRef = useRef(false);
	const milestoneRef = useRef(false);
	const clipUrlRef = useRef<string | undefined>(undefined);
	const [mirrored, setMirrored] = useState(true);
	const [mode, setMode] = useState<Mode | undefined>(undefined);
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState<ErrorKey | undefined>(undefined);
	const [errorMode, setErrorMode] = useState<Mode | undefined>(undefined);
	const [capturing, setCapturing] = useState(false);
	const [elapsed, setElapsed] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [clip, setClip] = useState<File | undefined>(undefined);
	const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
	const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
	const [selectedCam, setSelectedCam] = useState<string | undefined>(undefined);
	const [selectedMic, setSelectedMic] = useState<string | undefined>(undefined);
	const successTimer = useRef<number | undefined>(undefined);

	const stopTracks = useCallback(() => {
		if (streamRef.current !== undefined) stoppedRef.current.add(streamRef.current);
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = undefined;
		activeCamRef.current = undefined;
		activeMicRef.current = undefined;
		if (previewRef.current !== null && previewRef.current !== undefined) previewRef.current.srcObject = null;
	}, []);

	const showStatus = useCallback(
		(kind: "status" | "alert", text: string, ttl = 6000) => {
			writeStatus(key, { status: { kind, text } });
			if (successTimer.current !== undefined) window.clearTimeout(successTimer.current);
			if (kind === "status") {
				successTimer.current = window.setTimeout(() => writeStatus(key, { status: undefined }), ttl);
			}
		},
		[key],
	);

	const fail = useCallback(
		(statusKey: ErrorKey, download?: File, focusMode: Mode = mode ?? "photo") => {
			setCapturing(false);
			setPhase("error");
			setError(statusKey);
			setErrorMode(focusMode);
			if (download !== undefined) {
				writeStatus(key, {
					download,
					downloadUrl: URL.createObjectURL(download),
					downloadable:
						statusKey === "attachUnavailable" || statusKey === "photoTooLarge" || statusKey === "videoTooLarge",
				});
			}
			showStatus("alert", t(statusKey));
			(focusMode === "video" ? videoRef : cameraRef).current?.focus();
		},
		[key, showStatus, t, mode],
	);

	const closeCard = useCallback(
		(announce: string, kind: Status["kind"] = "status", ttl = 3000, focusMode: Mode = mode ?? "photo") => {
			tokenRef.current += 1;
			if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
			const recorder = recorderRef.current;
			if (recorder !== undefined) {
				recorder.onstop = null;
				recorder.ondataavailable = null;
				recorder.onerror = null;
				if (recorder.state !== "inactive") recorder.stop();
			}
			recorderRef.current = undefined;
			reviewRef.current?.pause();
			stopTracks();
			if (clipUrlRef.current !== undefined) {
				URL.revokeObjectURL(clipUrlRef.current);
				clipUrlRef.current = undefined;
			}
			setClip(undefined);
			setPlaying(false);
			setPhase("idle");
			setMode(undefined);
			setError(undefined);
			showStatus(kind, announce, ttl);
			(focusMode === "video" ? videoRef : cameraRef).current?.focus();
		},
		[stopTracks, showStatus, mode],
	);

	// Leaving the component releases the camera and clears this composer's status and download.
	useEffect(
		() => () => {
			tokenRef.current += 1;
			if (successTimer.current !== undefined) window.clearTimeout(successTimer.current);
			if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
			const recorder = recorderRef.current;
			if (recorder !== undefined) {
				recorder.onstop = null;
				recorder.ondataavailable = null;
				recorder.onerror = null;
				if (recorder.state !== "inactive") recorder.stop();
			}
			recorderRef.current = undefined;
			reviewRef.current?.pause();
			if (clipUrlRef.current !== undefined) URL.revokeObjectURL(clipUrlRef.current);
			stopTracks();
			writeStatus(key, { status: undefined, download: undefined, downloadUrl: undefined, downloadable: false });
		},
		[key, stopTracks],
	);

	const listDevices = useCallback(async () => {
		try {
			const all = await navigator.mediaDevices.enumerateDevices();
			const cams = all.filter((device) => device.kind === "videoinput");
			const micsFound = all.filter((device) => device.kind === "audioinput");
			setCameras(cams);
			setMics(micsFound);
			if (cams.length > 0 && !cams.some((device) => device.deviceId === activeCamRef.current)) {
				setSelectedCam(cams[0]!.deviceId);
			}
			if (micsFound.length > 0 && !micsFound.some((device) => device.deviceId === activeMicRef.current)) {
				setSelectedMic(micsFound[0]!.deviceId);
			}
		} catch {
			setCameras([]);
			setMics([]);
		}
	}, []);

	const assignStream = useCallback((stream: MediaStream) => {
		streamRef.current = stream;
		const video = previewRef.current;
		if (video !== null && video !== undefined) {
			video.srcObject = stream;
			void video.play().catch(() => {});
		}
		const videoTrack = stream.getVideoTracks()[0];
		const audioTrack = stream.getAudioTracks()[0];
		const settings = videoTrack?.getSettings();
		setMirrored(settings?.facingMode !== "environment");
		activeCamRef.current = settings?.deviceId || undefined;
		if (settings?.deviceId) setSelectedCam(settings.deviceId);
		activeMicRef.current = audioTrack?.getSettings().deviceId || undefined;
		if (activeMicRef.current) setSelectedMic(activeMicRef.current);
	}, []);

	// Tab hidden: while requesting, mark hidden so a late stream is stopped; while capturing or reviewing, discard.
	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				hiddenRef.current = true;
				if (phase === "preview" || phase === "recording" || phase === "finishing" || phase === "review") {
					tokenRef.current += 1;
					if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
					const recorder = recorderRef.current;
					if (recorder !== undefined) {
						recorder.onstop = null;
						recorder.ondataavailable = null;
						recorder.onerror = null;
						if (recorder.state !== "inactive") recorder.stop();
					}
					recorderRef.current = undefined;
					reviewRef.current?.pause();
					stopTracks();
					if (clipUrlRef.current !== undefined) {
						URL.revokeObjectURL(clipUrlRef.current);
						clipUrlRef.current = undefined;
					}
					setClip(undefined);
					setPlaying(false);
					setPhase("idle");
					setMode(undefined);
					setError(undefined);
					showStatus("alert", t("tabHidden"));
					(mode === "video" ? videoRef : cameraRef).current?.focus();
				}
			} else {
				hiddenRef.current = false;
			}
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, [phase, mode, t, stopTracks, showStatus]);

	// Focus the primary action when a card opens, and feed the stream to the video element that just mounted.
	useEffect(() => {
		if (phase !== "preview") return;
		const video = previewRef.current;
		if (video !== null && video !== undefined && streamRef.current !== undefined) {
			video.srcObject = streamRef.current;
			void video.play().catch(() => {});
		}
		(mode === "video" ? startRef : takeRef).current?.focus();
	}, [phase, mode]);

	// Focus Attach video when the review opens.
	useEffect(() => {
		if (phase === "review") attachRef.current?.focus();
	}, [phase]);

	const discardRecording = useCallback(() => {
		tokenRef.current += 1;
		if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
		const recorder = recorderRef.current;
		if (recorder !== undefined) {
			recorder.onstop = null;
			recorder.ondataavailable = null;
			recorder.onerror = null;
			if (recorder.state !== "inactive") recorder.stop();
		}
		recorderRef.current = undefined;
		stopTracks();
		if (clipUrlRef.current !== undefined) {
			URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = undefined;
		}
		setClip(undefined);
		setPlaying(false);
		setPhase("idle");
		setMode(undefined);
		setError(undefined);
		showStatus("status", t("videoDiscarded"), 4000);
		videoRef.current?.focus();
	}, [stopTracks, showStatus, t]);

	// Document-level key handling while a card is open (capture phase), so Esc/Tab cannot escape the card
	// after a click on the non-focusable preview. Tab cycles the card's controls, Shift+Tab too.
	useEffect(() => {
		if (phase !== "preview" && phase !== "recording" && phase !== "finishing" && phase !== "review") return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				if (phase === "recording" || phase === "finishing") discardRecording();
				else closeCard(mode === "video" ? t("videoDiscarded") : t("cameraClosed"));
			} else if (event.key === "Tab") {
				event.preventDefault();
				event.stopPropagation();
				const controls = Array.from(
					cardRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), select:not([disabled])") ?? [],
				);
				if (controls.length === 0) return;
				const index = controls.indexOf(document.activeElement as HTMLElement);
				const next = event.shiftKey
					? controls[(index - 1 + controls.length) % controls.length]
					: controls[(index + 1) % controls.length];
				next?.focus();
			}
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [phase, mode, t, closeCard, discardRecording]);

	// A camera unplugged while the preview is open: a track ending we did not cause, or the device vanishing.
	useEffect(() => {
		if (phase !== "preview" && phase !== "recording") return;
		const onEnded = () => {
			if (streamRef.current !== undefined && stoppedRef.current.has(streamRef.current)) return;
			tokenRef.current += 1;
			if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
			const recorder = recorderRef.current;
			if (recorder !== undefined) {
				recorder.onstop = null;
				recorder.ondataavailable = null;
				recorder.onerror = null;
				if (recorder.state !== "inactive") recorder.stop();
			}
			recorderRef.current = undefined;
			reviewRef.current?.pause();
			stopTracks();
			if (clipUrlRef.current !== undefined) {
				URL.revokeObjectURL(clipUrlRef.current);
				clipUrlRef.current = undefined;
			}
			setClip(undefined);
			setPlaying(false);
			const failedMode = mode ?? "photo";
			const key = failedMode === "video" ? "videoDisconnected" : "cameraDisconnected";
			setPhase("error");
			setError(key);
			setErrorMode(failedMode);
			showStatus("alert", t(key));
			(failedMode === "video" ? videoRef : cameraRef).current?.focus();
		};
		const onDeviceChange = () => {
			void listDevices();
		};
		const tracks = streamRef.current?.getTracks() ?? [];
		for (const track of tracks) track.addEventListener("ended", onEnded);
		navigator.mediaDevices?.addEventListener("devicechange", onDeviceChange);
		return () => {
			for (const track of tracks) track.removeEventListener("ended", onEnded);
			navigator.mediaDevices?.removeEventListener("devicechange", onDeviceChange);
		};
	}, [phase, mode, t, stopTracks, showStatus, listDevices]);

	// A press outside the card closes it, as Cancel does.
	useEffect(() => {
		if (phase !== "preview" && phase !== "recording" && phase !== "finishing" && phase !== "review") return;
		const onPointer = (event: PointerEvent) => {
			const target = event.target as Node;
			if (
				!cardRef.current?.contains(target) &&
				!cameraRef.current?.contains(target) &&
				!videoRef.current?.contains(target)
			) {
				if (phase === "recording" || phase === "finishing") discardRecording();
				else closeCard(mode === "video" ? t("videoDiscarded") : t("cameraClosed"));
			}
		};
		document.addEventListener("pointerdown", onPointer);
		return () => document.removeEventListener("pointerdown", onPointer);
	}, [phase, mode, t, closeCard, discardRecording]);

	type Request = { readonly stream: MediaStream } | { readonly key: ErrorKey };
	const requestStream = async (
		target: Mode,
		camId?: string,
		micId?: string,
		switching = false,
		disconnectKey: ErrorKey = "cameraDisconnected",
	): Promise<Request | undefined> => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				video:
					camId === undefined
						? { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
						: { deviceId: { exact: camId } },
				audio:
					target === "video"
						? micId === undefined
							? { echoCancellation: true, noiseSuppression: true }
							: { deviceId: { exact: micId }, echoCancellation: true, noiseSuppression: true }
						: false,
			});
			return { stream };
		} catch (caught) {
			if (cancelRef.current || hiddenRef.current) return undefined;
			if (
				target === "video" &&
				(caught instanceof DOMException || caught instanceof Error) &&
				caught.name === "NotAllowedError"
			) {
				const denied = await permissionDenied();
				return { key: denied ?? "bothBlocked" };
			}
			const name = caught instanceof DOMException || caught instanceof Error ? caught.name : "";
			const key =
				switching && (name === "NotFoundError" || name === "OverconstrainedError")
					? disconnectKey
					: target === "video"
						? videoErrorKeyOf(caught)
						: errorKeyOf(caught);
			return { key };
		}
	};

	/** Which permission is denied, when exactly one of camera/microphone is denied; otherwise undefined. */
	async function permissionDenied(): Promise<ErrorKey | undefined> {
		try {
			const camera = await navigator.permissions?.query({ name: "camera" });
			const mic = await navigator.permissions?.query({ name: "microphone" });
			if (camera?.state === "denied" && mic?.state !== "denied") return "cameraBlockedVideo";
			if (mic?.state === "denied" && camera?.state !== "denied") return "micBlocked";
		} catch {
			// The Permissions API is best-effort; fall back to the combined copy.
		}
		return undefined;
	}

	const open = async (target: Mode, force = false) => {
		if (
			!force &&
			(phase === "preview" || phase === "recording" || phase === "review" || phase === "requesting" || capturing)
		)
			return;
		if (!window.isSecureContext || navigator.mediaDevices?.getUserMedia === undefined) {
			fail(
				target === "video" ? "videoInsecure" : window.isSecureContext ? "unsupported" : "insecure",
				undefined,
				target,
			);
			return;
		}
		if (target === "video" && probeMimeType() === undefined) {
			fail("videoUnsupported", undefined, target);
			return;
		}
		// A new capture revokes any earlier download and discards any earlier review clip.
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false });
		reviewRef.current?.pause();
		if (clipUrlRef.current !== undefined) {
			URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = undefined;
		}
		setClip(undefined);
		setPlaying(false);
		cancelRef.current = false;
		hiddenRef.current = false;
		setPhase("requesting");
		setError(undefined);
		setMode(target);
		showStatus("status", t(target === "video" ? "waitingVideoPermission" : "waitingPermission"));
		const result = await requestStream(
			target,
			target === "photo" ? selectedCam : undefined,
			target === "video" ? selectedMic : undefined,
		);
		if (result === undefined) {
			if (cancelRef.current || hiddenRef.current) {
				setPhase("idle");
				setMode(undefined);
				writeStatus(key, { status: undefined });
			}
			return;
		}
		if ("key" in result) {
			fail(result.key, undefined, target);
			return;
		}
		if (cancelRef.current || hiddenRef.current) {
			for (const track of result.stream.getTracks()) track.stop();
			setPhase("idle");
			setMode(undefined);
			writeStatus(key, { status: undefined });
			return;
		}
		assignStream(result.stream);
		setPhase("preview");
		showStatus("status", t(target === "video" ? "videoPreviewReady" : "previewReady"));
		void listDevices();
	};

	const switchDevice = async (kind: "camera" | "microphone", deviceId: string) => {
		const previousCam = activeCamRef.current;
		const previousMic = activeMicRef.current;
		const camId = kind === "camera" ? (deviceId === "" ? undefined : deviceId) : activeCamRef.current;
		const micId = kind === "microphone" ? (deviceId === "" ? undefined : deviceId) : activeMicRef.current;
		stopTracks();
		const result = await requestStream(
			mode ?? "video",
			camId,
			micId,
			true,
			kind === "microphone" ? "micDisconnected" : "cameraDisconnected",
		);
		if (result !== undefined && "stream" in result) {
			assignStream(result.stream);
			setPhase("preview");
			const label =
				kind === "camera"
					? cameras.find((device) => device.deviceId === deviceId)?.label || t("browserDefault")
					: mics.find((device) => device.deviceId === deviceId)?.label || t("browserDefault");
			showStatus("status", t(kind === "camera" ? "deviceChanged" : "micChanged", label));
			return;
		}
		// Restore the previous devices first; only if no stream can be restored does the card close.
		const back = await requestStream(mode ?? "video", previousCam, previousMic);
		if (back !== undefined && "stream" in back) {
			assignStream(back.stream);
			setPhase("preview");
			if (result !== undefined && "key" in result) showStatus("alert", t(result.key));
			return;
		}
		activeCamRef.current = undefined;
		activeMicRef.current = undefined;
		setSelectedCam(undefined);
		setSelectedMic(undefined);
		if (result !== undefined && "key" in result) fail(result.key, undefined, mode ?? "video");
		if (cancelRef.current || hiddenRef.current) setPhase("idle");
	};

	const attachFile = (
		file: File,
		successKey: "photoAdded" | "videoAdded",
		tooLargeKey: "photoTooLarge" | "videoTooLarge",
		focusMode: Mode,
	) => {
		if (file.size > MAX_BYTES) return fail(tooLargeKey, file, focusMode);
		if (focusMode === "video") showStatus("status", t("addingVideo"));
		const zone = (focusMode === "video" ? videoRef : cameraRef).current?.closest("[data-attach-drop]");
		if (zone === null || zone === undefined) return fail("attachUnavailable", file, focusMode);
		const data = new DataTransfer();
		data.items.add(file);
		const handled = zone.dispatchEvent(
			new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
		);
		// dispatchEvent returns false when the handler called preventDefault(), i.e. the drop was taken.
		if (handled) return fail("attachUnavailable", file, focusMode);
		if (clipUrlRef.current !== undefined) {
			URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = undefined;
		}
		setClip(undefined);
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false });
		setCapturing(false);
		setPhase("idle");
		setMode(undefined);
		showStatus("status", t(successKey));
		(focusMode === "video" ? videoRef : cameraRef).current?.focus();
	};

	const takePhoto = async () => {
		if (phase !== "preview" || mode !== "photo" || capturing) return;
		const video = previewRef.current;
		if (video === null || video === undefined || video.videoWidth === 0)
			return fail("captureFailed", undefined, "photo");
		const token = ++tokenRef.current;
		setCapturing(true);
		const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
		const width = Math.max(1, Math.round(video.videoWidth * scale));
		const height = Math.max(1, Math.round(video.videoHeight * scale));
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (ctx === null) {
			setCapturing(false);
			return fail("captureFailed", undefined, "photo");
		}
		if (mirrored) {
			ctx.translate(width, 0);
			ctx.scale(-1, 1);
		}
		ctx.drawImage(video, 0, 0, width, height);
		stopTracks();
		canvas.toBlob(
			(blob) => {
				if (token !== tokenRef.current) return; // Cancelled, hidden, or unmounted: never attach.
				if (blob === null) return fail("captureFailed", undefined, "photo");
				attachFile(
					new File([blob], fileNameOf(new Date(), "photo", "jpg"), { type: "image/jpeg" }),
					"photoAdded",
					"photoTooLarge",
					"photo",
				);
			},
			"image/jpeg",
			0.9,
		);
	};

	const startRecording = () => {
		if (phase !== "preview" || mode !== "video" || streamRef.current === undefined) return;
		const mimeType = probeMimeType();
		if (mimeType === undefined) return fail("videoUnsupported", undefined, "video");
		const token = ++tokenRef.current;
		let recorder: MediaRecorder;
		try {
			recorder = new MediaRecorder(streamRef.current, {
				mimeType,
				videoBitsPerSecond: 2_500_000,
				audioBitsPerSecond: 128_000,
			});
		} catch {
			stopTracks();
			return fail("recorderFailed", undefined, "video");
		}
		chunksRef.current = [];
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) chunksRef.current.push(event.data);
		};
		recorder.onstop = () => {
			if (token !== tokenRef.current) return;
			recorderRef.current = undefined;
			if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
			const elapsed = performance.now() - startedAtRef.current;
			const blob = new Blob(chunksRef.current, { type: mimeType });
			if (elapsed < MIN_MS) {
				setPhase("error");
				setError("tooShort");
				setErrorMode("video");
				showStatus("alert", t("tooShort"));
				videoRef.current?.focus();
				return;
			}
			if (blob.size === 0) {
				setPhase("error");
				setError("emptyClip");
				setErrorMode("video");
				showStatus("alert", t("emptyClip"));
				videoRef.current?.focus();
				return;
			}
			const file = new File([blob], fileNameOf(new Date(), "video", mimeType.includes("mp4") ? "mp4" : "webm"), {
				type: mimeType,
			});
			if (clipUrlRef.current !== undefined) URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = URL.createObjectURL(file);
			setClip(file);
			setPhase("review");
			setPlaying(false);
			showStatus("status", t("reviewReady"));
		};
		recorder.onerror = () => {
			if (token !== tokenRef.current) return;
			recorderRef.current = undefined;
			if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
			stopTracks();
			setPhase("error");
			setError("recorderFailed");
			setErrorMode("video");
			showStatus("alert", t("recorderFailed"));
			videoRef.current?.focus();
		};
		recorderRef.current = recorder;
		startedAtRef.current = performance.now();
		firedRef.current = false;
		milestoneRef.current = false;
		setPhase("recording");
		setElapsed(0);
		showStatus("status", t("recording"));
		try {
			recorder.start(250);
		} catch {
			recorderRef.current = undefined;
			stopTracks();
			return fail("recorderFailed", undefined, "video");
		}
		intervalRef.current = window.setInterval(() => {
			const elapsed = performance.now() - startedAtRef.current;
			setElapsed(Math.min(elapsed, CAP_MS));
			if (elapsed >= MILESTONE_MS && !milestoneRef.current) {
				milestoneRef.current = true;
				showStatus("status", t("recording10Left"));
			}
			if (elapsed >= CAP_MS && !firedRef.current) {
				firedRef.current = true;
				stopRecording("cap");
			}
		}, 250);
	};

	const stopRecording = (reason: "user" | "cap") => {
		if (recorderRef.current === undefined || recorderRef.current.state !== "recording") return;
		if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
		recorderRef.current.stop();
		stopTracks();
		setPhase("finishing");
		showStatus("status", t(reason === "cap" ? "recordingLimit" : "finishing"));
	};

	const retake = async () => {
		reviewRef.current?.pause();
		if (clipUrlRef.current !== undefined) {
			URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = undefined;
		}
		setClip(undefined);
		setPlaying(false);
		await open("video", true);
	};

	const togglePlay = async () => {
		const video = reviewRef.current;
		if (video === null || video === undefined) return;
		if (video.paused) {
			try {
				await video.play();
				setPlaying(true);
			} catch {
				setPlaying(false);
			}
		} else {
			video.pause();
			setPlaying(false);
		}
	};

	const onButton = (target: Mode) => {
		if (phase === "requesting") {
			if (target === mode) {
				cancelRef.current = true;
				setPhase("idle");
				writeStatus(key, { status: undefined });
			} else {
				showStatus("status", t(target === "video" ? "closeCameraFirst" : "closeVideoFirst"));
			}
			return;
		}
		if (phase === "preview" || phase === "recording" || phase === "review" || phase === "finishing") {
			if (target !== mode) {
				showStatus("status", t(target === "video" ? "closeCameraFirst" : "closeVideoFirst"));
			}
			return;
		}
		void open(target);
	};

	const cameraLabel =
		phase === "requesting" && mode === "photo"
			? t("cancelRequest")
			: phase === "error" && errorMode === "photo" && error !== undefined
				? `${t(error)} ${t("retry")}`
				: t("camera");
	const videoLabel =
		phase === "requesting" && mode === "video"
			? t("cancelVideoRequest")
			: phase === "error" && errorMode === "video" && error !== undefined
				? `${t(error)} ${t("retry")}`
				: t("video");
	const cardOpen = phase === "preview" || phase === "recording" || phase === "review" || phase === "finishing";
	const captureActive = cardOpen || phase === "requesting";
	const selectedCamLabel = cameras.find((device) => device.deviceId === selectedCam)?.label || t("browserDefault");
	const selectedMicLabel = mics.find((device) => device.deviceId === selectedMic)?.label || t("browserDefault");

	const deviceSelect = (
		kind: "camera" | "microphone",
		devices: MediaDeviceInfo[],
		selected: string | undefined,
		onPick: (id: string) => void,
	) =>
		devices.length > 1 ? (
			<div>
				<label htmlFor={`${key}-${kind}`}>
					{t(kind === "camera" ? "cameraLabel" : "micLabel")}
					<select
						id={`${key}-${kind}`}
						onChange={(event) => void onPick(event.target.value)}
						value={selected ?? ""}
					>
						<option value="">{t("browserDefault")}</option>
						{devices.map((device) => (
							<option key={device.deviceId} value={device.deviceId}>
								{device.label || t("browserDefault")}
							</option>
						))}
					</select>
				</label>
			</div>
		) : (
			<Text>{`${t(kind === "camera" ? "cameraLabel" : "micLabel")}: ${kind === "camera" ? selectedCamLabel : selectedMicLabel}`}</Text>
		);

	return (
		<span style={{ position: "relative", display: "inline-flex" }}>
			{cardOpen && (
				<div
					aria-label={t(mode === "video" ? "videoDialog" : "camera")}
					aria-modal="false"
					data-photo-card=""
					ref={cardRef}
					role="dialog"
					style={{
						position: "absolute",
						bottom: "calc(100% + 0.5rem)",
						right: 0,
						width: "20rem",
						maxWidth: "90vw",
						padding: "0.5rem",
						borderRadius: "0.5rem",
						background: "Canvas",
						color: "CanvasText",
						border: "1px solid GrayText",
						zIndex: 2,
					}}
				>
					{mode === "video" && phase === "review" && clip !== undefined ? (
						<>
							{/* The review clip is the user's own unsent recording; no caption track applies (UX spec). */}
							{/* biome-ignore lint/a11y/useMediaCaption: a private preview clip; no caption track applies */}
							<video
								aria-label={t("recordedClip")}
								ref={reviewRef}
								src={clipUrlRef.current}
								playsInline
								onEnded={() => setPlaying(false)}
								style={{
									width: "100%",
									aspectRatio: "4 / 3",
									objectFit: "contain",
									background: "black",
									transform: mirrored ? "scaleX(-1)" : undefined,
								}}
								tabIndex={-1}
							/>
							<div style={{ display: "flex", gap: "0.5rem" }}>
								<Button hierarchy="tertiary" onClick={() => void togglePlay()}>
									{playing ? t("pausePreview") : t("playPreview")}
								</Button>
								<Button
									hierarchy="primary"
									onClick={() => attachFile(clip, "videoAdded", "videoTooLarge", "video")}
									ref={attachRef}
								>
									{t("attachVideo")}
								</Button>
								<Button hierarchy="tertiary" onClick={() => void retake()}>
									{t("retake")}
								</Button>
								<Button hierarchy="tertiary" onClick={discardRecording}>
									{t("discard")}
								</Button>
							</div>
						</>
					) : (
						<>
							<video
								autoPlay
								muted
								playsInline
								ref={previewRef}
								style={{
									width: "100%",
									aspectRatio: "4 / 3",
									objectFit: "contain",
									background: "black",
									transform: mirrored ? "scaleX(-1)" : undefined,
								}}
								tabIndex={-1}
							/>
							<Text>{t(mode === "video" ? "videoPreviewNotice" : "previewNotice")}</Text>
							{mode === "photo" ? (
								deviceSelect("camera", cameras, selectedCam, (id) => void switchDevice("camera", id))
							) : phase === "preview" ? (
								<>
									{deviceSelect("camera", cameras, selectedCam, (id) => void switchDevice("camera", id))}
									{deviceSelect("microphone", mics, selectedMic, (id) => void switchDevice("microphone", id))}
								</>
							) : null}
							<div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
								{mode === "video" && phase === "recording" && (
									<span
										aria-hidden="true"
										style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}
									>
										<span
											style={{ width: "0.6rem", height: "0.6rem", borderRadius: "50%", background: "red" }}
										/>
										<Text aria-hidden="true">{`0:${String(Math.floor(elapsed / 1000)).padStart(2, "0")} of 0:30`}</Text>
									</span>
								)}
								{mode === "photo" ? (
									<Button
										aria-busy={capturing}
										disabled={capturing}
										hierarchy="primary"
										onClick={() => void takePhoto()}
										ref={takeRef}
									>
										{t("takePhoto")}
									</Button>
								) : phase === "recording" || phase === "finishing" ? (
									<Button
										aria-busy={phase === "finishing"}
										disabled={phase === "finishing"}
										hierarchy="primary"
										onClick={() => stopRecording("user")}
									>
										{t("stopRecording")}
									</Button>
								) : (
									<Button hierarchy="primary" onClick={startRecording} ref={startRef}>
										{t("startRecording")}
									</Button>
								)}
								<Button
									data-cancel=""
									hierarchy="tertiary"
									onClick={() =>
										mode === "video" && phase === "recording"
											? discardRecording()
											: closeCard(mode === "video" ? t("videoDiscarded") : t("cameraClosed"))
									}
								>
									{t("cancel")}
								</Button>
							</div>
						</>
					)}
				</div>
			)}
			<IconButton
				aria-disabled={captureActive && mode === "video"}
				aria-label={cameraLabel}
				aria-busy={phase === "requesting" && mode === "photo"}
				hierarchy="tertiary"
				onClick={() => onButton("photo")}
				ref={cameraRef}
				title={captureActive && mode === "video" ? t("closeVideoFirst") : undefined}
			>
				{phase === "error" && errorMode === "photo" ? <ErrorIcon aria-hidden="true" /> : <ImageIcon />}
			</IconButton>
			<Button
				aria-disabled={captureActive && mode === "photo"}
				aria-label={videoLabel}
				aria-busy={phase === "requesting" && mode === "video"}
				hierarchy="tertiary"
				onClick={() => onButton("video")}
				ref={videoRef}
				title={captureActive && mode === "photo" ? t("closeCameraFirst") : undefined}
			>
				{phase === "error" && errorMode === "video" ? (
					<ErrorIcon aria-hidden="true" />
				) : (
					<ComputerIcon aria-hidden="true" />
				)}
				{t("videoButton")}
			</Button>
		</span>
	);
}

/** The single status/live region, in the composer's below slot. Mounted and empty when idle; exactly one instance. */
function StatusLine(props: ComposerButtonProps) {
	const hidden = useMobileAppHidden();
	return hidden ? null : <StatusLineEnabled {...props} />;
}

function StatusLineEnabled(props: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const key = keyOf(props.where);
	const { status, download, downloadUrl, downloadable } = useStatus(key);
	const statusStyle: CSSProperties =
		status === undefined
			? {
					position: "absolute",
					width: 1,
					height: 1,
					padding: 0,
					margin: -1,
					overflow: "hidden",
					clip: "rect(0, 0, 0, 0)",
					whiteSpace: "nowrap",
					border: 0,
				}
			: {
					width: "max-content",
					maxWidth: "min(24rem, 90vw)",
					padding: "0.25rem 0.5rem",
					borderRadius: "0.5rem",
					background: "Canvas",
					color: "CanvasText",
					border: "1px solid GrayText",
				};
	return (
		<div data-apizza-status="">
			<output
				aria-live={status?.kind === "alert" ? "assertive" : "polite"}
				role={status?.kind === "alert" ? "alert" : "status"}
				style={statusStyle}
			>
				{status?.text}
			</output>
			{status?.kind === "alert" && (
				<Button
					hierarchy="tertiary"
					onClick={() =>
						writeStatus(key, {
							status: undefined,
							download: undefined,
							downloadUrl: undefined,
							downloadable: false,
						})
					}
				>
					{t("dismiss")}
				</Button>
			)}
			{downloadable && download !== undefined && downloadUrl !== undefined && (
				<a href={downloadUrl} download={download.name}>
					{t("download")}
				</a>
			)}
		</div>
	);
}
