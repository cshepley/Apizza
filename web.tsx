// The shared capture modal for the composer: one button opens a true modal (role="dialog", aria-modal) with a
// live preview, a snapshot control, and a recording control. Photos and video share one state machine and one
// below-slot live region while closed; while the modal is open, the live region moves inside the modal so
// exactly one live region exists at all times. Nothing is sent or submitted.

import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorIcon, ImageIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { messages } from "./messages.ts";
import { useMobileAppHidden } from "./mobile.ts";
import { apizzaPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: apizzaPlugin.id("camera"), component: CaptureControls });
	composerPart(self, { slot: "below", part: apizzaPlugin.id("status"), component: StatusLine });
	self.contribute(Translations, messages.translations);
});

type Phase = "idle" | "requesting" | "preview" | "recording" | "finishing" | "photoReview" | "review" | "error";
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

function fileNameOf(now: Date, kind: "photo" | "video", ext: string): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${kind}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${ext}`;
}

// --- Per-composer status store: one live region, scoped by the composer's `where` (workspace/session/conversation).
// `modalOpen` moves the live region into the modal while it is open; the below-slot instance unmounts then.

type StatusState = {
	readonly status: Status | undefined;
	readonly download: File | undefined;
	readonly downloadUrl: string | undefined;
	readonly downloadable: boolean;
	readonly modalOpen: boolean;
};

const EMPTY: StatusState = {
	status: undefined,
	download: undefined,
	downloadUrl: undefined,
	downloadable: false,
	modalOpen: false,
};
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
	// The phone app has its own Photos picker; browser tabs keep the capture control at every width.
	const hidden = useMobileAppHidden();
	return hidden ? null : <CaptureControlsEnabled {...props} />;
}

function CaptureControlsEnabled(props: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const key = keyOf(props.where);
	const { modalOpen } = useStatus(key);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const modalRef = useRef<HTMLDivElement>(null);
	const snapshotRef = useRef<HTMLButtonElement>(null);
	const recordRef = useRef<HTMLButtonElement>(null);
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
	const errorReturnPhase = useRef<Phase>("idle");
	const recorderRef = useRef<MediaRecorder | undefined>(undefined);
	const chunksRef = useRef<Blob[]>([]);
	const startedAtRef = useRef(0);
	const intervalRef = useRef<number | undefined>(undefined);
	const firedRef = useRef(false);
	const milestoneRef = useRef(false);
	const clipUrlRef = useRef<string | undefined>(undefined);
	const photoUrlRef = useRef<string | undefined>(undefined);
	const [mirrored, setMirrored] = useState(true);
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState<ErrorKey | undefined>(undefined);
	const [capturing, setCapturing] = useState(false);
	const [elapsed, setElapsed] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [clip, setClip] = useState<File | undefined>(undefined);
	const [photo, setPhoto] = useState<File | undefined>(undefined);
	const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
	const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
	const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
	const [selectedCam, setSelectedCam] = useState<string | undefined>(undefined);
	const [selectedMic, setSelectedMic] = useState<string | undefined>(undefined);
	const [audioReady, setAudioReady] = useState(false);
	const successTimer = useRef<number | undefined>(undefined);

	const stopTracks = useCallback(() => {
		if (streamRef.current !== undefined) stoppedRef.current.add(streamRef.current);
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = undefined;
		activeCamRef.current = undefined;
		activeMicRef.current = undefined;
		setAudioReady(false);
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
		(statusKey: ErrorKey, download?: File) => {
			errorReturnPhase.current = phase;
			setCapturing(false);
			setPhase("error");
			setError(statusKey);
			if (download !== undefined) {
				writeStatus(key, {
					download,
					downloadUrl: URL.createObjectURL(download),
					downloadable:
						statusKey === "attachUnavailable" || statusKey === "photoTooLarge" || statusKey === "videoTooLarge",
				});
			}
			showStatus("alert", t(statusKey));
			const target = modalRef.current?.querySelector<HTMLElement>("button:not([disabled])") ?? buttonRef.current;
			target?.focus();
		},
		[key, showStatus, t, phase],
	);

	const previewError = useCallback(
		(statusKey: ErrorKey) => {
			setError(statusKey);
			showStatus("alert", t(statusKey));
			recordRef.current?.focus();
		},
		[showStatus, t],
	);

	const closeModal = useCallback(
		(announce: string, kind: Status["kind"] = "status", ttl = 3000) => {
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
			if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
			photoUrlRef.current = undefined;
			setClip(undefined);
			setPhoto(undefined);
			setPhotoUrl(undefined);
			setPlaying(false);
			setPhase("idle");
			setError(undefined);
			writeStatus(key, { modalOpen: false });
			showStatus(kind, announce, ttl);
			buttonRef.current?.focus();
		},
		[stopTracks, showStatus, key],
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
			if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
			photoUrlRef.current = undefined;
			stopTracks();
			writeStatus(key, {
				status: undefined,
				download: undefined,
				downloadUrl: undefined,
				downloadable: false,
				modalOpen: false,
			});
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

	// The modal is portaled outside the app root, so the root can be inert without inerting the dialog.
	useEffect(() => {
		const root = document.getElementById("root");
		if (root === null) return;
		const previous = root.inert;
		root.inert = modalOpen;
		return () => {
			root.inert = previous;
		};
	}, [modalOpen]);

	// Tab hidden: while requesting, mark hidden so a late stream is stopped; while capturing or reviewing, discard.
	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				hiddenRef.current = true;
				if (
					phase === "preview" ||
					phase === "recording" ||
					phase === "finishing" ||
					phase === "photoReview" ||
					phase === "review"
				) {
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
					if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
					photoUrlRef.current = undefined;
					setClip(undefined);
					setPhoto(undefined);
					setPhotoUrl(undefined);
					setPlaying(false);
					setPhase("idle");
					writeStatus(key, { modalOpen: false });
					showStatus("alert", t("tabHidden"));
					buttonRef.current?.focus();
				}
			} else {
				hiddenRef.current = false;
			}
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, [phase, t, stopTracks, showStatus, key]);

	// Focus the primary action when the modal opens, and feed the stream to the video element that just mounted.
	useEffect(() => {
		if (phase !== "preview" && phase !== "photoReview") return;
		const video = previewRef.current;
		if (video !== null && video !== undefined && streamRef.current !== undefined) {
			video.srcObject = streamRef.current;
			void video.play().catch(() => {});
		}
		if (phase === "preview") snapshotRef.current?.focus();
	}, [phase]);

	// Focus Attach when a review opens.
	useEffect(() => {
		if (phase === "review" || phase === "photoReview") attachRef.current?.focus();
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
		setPhase("idle");
		setError(undefined);
		writeStatus(key, { modalOpen: false });
		showStatus("status", t("videoDiscarded"), 4000);
		buttonRef.current?.focus();
	}, [stopTracks, showStatus, key, t]);

	// Document-level key handling while the modal is open (capture phase), so Esc/Tab cannot escape it.
	useEffect(() => {
		if (!modalOpen) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				if (phase === "recording" || phase === "finishing") discardRecording();
				else closeModal(phase === "review" || phase === "photoReview" ? t("videoDiscarded") : t("cameraClosed"));
			} else if (event.key === "Tab") {
				event.preventDefault();
				event.stopPropagation();
				const controls = Array.from(
					modalRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), select:not([disabled])") ?? [],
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
	}, [phase, t, closeModal, discardRecording, modalOpen]);

	// A camera unplugged while the modal is open: a track ending we did not cause, or the device vanishing.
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
			setPhase("error");
			setError("cameraDisconnected");
			showStatus("alert", t("cameraDisconnected"));
			buttonRef.current?.focus();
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
	}, [phase, t, stopTracks, showStatus, listDevices]);

	// Backdrop clicks do not close the modal; only the Close button and Escape do.

	type Request = { readonly stream: MediaStream } | { readonly key: ErrorKey };
	const requestStream = async (
		camId?: string,
		micId?: string,
		videoOnly = false,
		switching = false,
		disconnectKey: ErrorKey = "cameraDisconnected",
	): Promise<Request | undefined> => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				video:
					camId === undefined
						? { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
						: { deviceId: { exact: camId } },
				audio: videoOnly
					? false
					: micId === undefined
						? { echoCancellation: true, noiseSuppression: true }
						: { deviceId: { exact: micId }, echoCancellation: true, noiseSuppression: true },
			});
			return { stream };
		} catch (caught) {
			if (cancelRef.current || hiddenRef.current) return undefined;
			const name = caught instanceof DOMException || caught instanceof Error ? caught.name : "";
			const key =
				switching && (name === "NotFoundError" || name === "OverconstrainedError")
					? disconnectKey
					: videoOnly
						? errorKeyOf(caught)
						: videoErrorKeyOf(caught);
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

	const open = async () => {
		if (phase !== "idle" && phase !== "error") return;
		if (!window.isSecureContext || navigator.mediaDevices?.getUserMedia === undefined) {
			fail(window.isSecureContext ? "unsupported" : "insecure");
			return;
		}
		// A new capture revokes any earlier download and opens the shared modal immediately.
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false, modalOpen: true });
		cancelRef.current = false;
		hiddenRef.current = false;
		setPhase("requesting");
		setError(undefined);
		showStatus("status", t("waitingPermission"));
		const result = await requestStream(undefined, undefined, true);
		if (result === undefined) {
			if (cancelRef.current || hiddenRef.current) {
				setPhase("idle");
				writeStatus(key, { status: undefined });
			}
			return;
		}
		if ("key" in result) {
			fail(result.key);
			return;
		}
		if (cancelRef.current || hiddenRef.current) {
			for (const track of result.stream.getTracks()) track.stop();
			setPhase("idle");
			writeStatus(key, { status: undefined });
			return;
		}
		assignStream(result.stream);
		setPhase("preview");
		writeStatus(key, { modalOpen: true });
		showStatus("status", t("previewReady"));
		void listDevices();
	};

	const switchDevice = async (kind: "camera" | "microphone", deviceId: string) => {
		const previousCam = activeCamRef.current;
		const previousMic = activeMicRef.current;
		const camId = kind === "camera" ? (deviceId === "" ? undefined : deviceId) : activeCamRef.current;
		const micId = kind === "microphone" ? (deviceId === "" ? undefined : deviceId) : activeMicRef.current;
		stopTracks();
		const result = await requestStream(
			camId,
			micId,
			false,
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
		// Restore the previous devices first; only if no stream can be restored does the modal close.
		const back = await requestStream(previousCam, previousMic);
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
		if (result !== undefined && "key" in result) fail(result.key);
		if (cancelRef.current || hiddenRef.current) setPhase("idle");
	};

	const attachFile = (
		file: File,
		successKey: "photoAdded" | "videoAdded",
		tooLargeKey: "photoTooLarge" | "videoTooLarge",
	) => {
		if (file.size > MAX_BYTES) return fail(tooLargeKey, file);
		if (successKey === "videoAdded") showStatus("status", t("addingVideo"));
		const zone = buttonRef.current?.closest("[data-attach-drop]");
		if (zone === null || zone === undefined) return fail("attachUnavailable", file);
		const data = new DataTransfer();
		data.items.add(file);
		const handled = zone.dispatchEvent(
			new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
		);
		// dispatchEvent returns false when the handler called preventDefault(), i.e. the drop was taken.
		if (handled) return fail("attachUnavailable", file);
		stopTracks();
		setError(undefined);
		if (clipUrlRef.current !== undefined) {
			URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = undefined;
		}
		if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
		photoUrlRef.current = undefined;
		setClip(undefined);
		setPhoto(undefined);
		setPhotoUrl(undefined);
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false });
		setCapturing(false);
		setPhase("idle");
		writeStatus(key, { modalOpen: false });
		showStatus("status", t(successKey));
		buttonRef.current?.focus();
	};

	const takePhoto = async (force = false) => {
		if ((!force && phase !== "preview") || (force && phase !== "photoReview") || capturing) return;
		const video = previewRef.current;
		if (video === null || video === undefined || video.videoWidth === 0) return fail("captureFailed");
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
			return fail("captureFailed");
		}
		if (mirrored) {
			ctx.translate(width, 0);
			ctx.scale(-1, 1);
		}
		ctx.drawImage(video, 0, 0, width, height);
		canvas.toBlob(
			(blob) => {
				if (token !== tokenRef.current) return; // Cancelled, hidden, or unmounted: never show it.
				if (blob === null) {
					setCapturing(false);
					return fail("captureFailed");
				}
				const file = new File([blob], fileNameOf(new Date(), "photo", "jpg"), { type: "image/jpeg" });
				if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
				const url = URL.createObjectURL(file);
				photoUrlRef.current = url;
				setPhoto(file);
				setPhotoUrl(url);
				setCapturing(false);
				setPhase("photoReview");
			},
			"image/jpeg",
			0.9,
		);
	};

	const startRecording = async () => {
		if (phase !== "preview") return;
		const mimeType = probeMimeType();
		if (mimeType === undefined) return previewError("videoUnsupported");
		if (!audioReady) {
			const result = await requestAudioOnly();
			if (!result) return; // The failure already announced; the preview stays usable.
		}
		if (streamRef.current === undefined) return;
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
			return fail("recorderFailed");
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
				showStatus("alert", t("tooShort"));
				buttonRef.current?.focus();
				return;
			}
			if (blob.size === 0) {
				setPhase("error");
				setError("emptyClip");
				showStatus("alert", t("emptyClip"));
				buttonRef.current?.focus();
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
			showStatus("alert", t("recorderFailed"));
			buttonRef.current?.focus();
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
			return fail("recorderFailed");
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

	/** Requests audio only and merges its track into the existing video stream, without restarting the video. */
	async function requestAudioOnly(): Promise<boolean> {
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio:
					selectedMic === undefined
						? { echoCancellation: true, noiseSuppression: true }
						: { deviceId: { exact: selectedMic }, echoCancellation: true, noiseSuppression: true },
			});
		} catch (caught) {
			if (cancelRef.current || hiddenRef.current) return false;
			if ((caught instanceof DOMException || caught instanceof Error) && caught.name === "NotAllowedError") {
				const denied = await permissionDenied();
				previewError(denied ?? "bothBlocked");
				return false;
			}
			previewError(videoErrorKeyOf(caught));
			return false;
		}
		const audioTrack = stream.getAudioTracks()[0];
		if (audioTrack === undefined) {
			for (const track of stream.getTracks()) track.stop();
			previewError("noDevice");
			return false;
		}
		const videoTracks = streamRef.current?.getVideoTracks() ?? [];
		const merged = new MediaStream([...videoTracks, audioTrack]);
		for (const track of stream.getTracks()) {
			if (track !== audioTrack) track.stop();
		}
		assignStream(merged);
		setAudioReady(true);
		return true;
	}

	const stopRecording = (reason: "user" | "cap") => {
		if (recorderRef.current === undefined || recorderRef.current.state !== "recording") return;
		if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
		recorderRef.current.stop();
		stopTracks();
		setPhase("finishing");
		showStatus("status", t(reason === "cap" ? "recordingLimit" : "finishing"));
	};

	const returnToPreview = async () => {
		reviewRef.current?.pause();
		if (clipUrlRef.current !== undefined) {
			URL.revokeObjectURL(clipUrlRef.current);
			clipUrlRef.current = undefined;
		}
		setClip(undefined);
		setPlaying(false);
		const result = await requestStream(undefined, undefined, true);
		if (result === undefined) return;
		if ("key" in result) {
			fail(result.key);
			return;
		}
		if (cancelRef.current || hiddenRef.current) {
			for (const track of result.stream.getTracks()) track.stop();
			return;
		}
		assignStream(result.stream);
		setPhase("preview");
		showStatus("status", t("previewReady"));
		void listDevices();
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

	const retry = () => {
		const previous = errorReturnPhase.current;
		setError(undefined);
		if ((previous === "photoReview" && photo !== undefined) || (previous === "review" && clip !== undefined)) {
			setPhase(previous);
			return;
		}
		void open();
	};

	const onButton = () => {
		if (phase === "requesting") {
			cancelRef.current = true;
			setPhase("idle");
			writeStatus(key, { modalOpen: false, status: undefined });
			return;
		}
		void open();
	};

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

	const modal = modalOpen && (
		<div
			aria-label={t("cameraDialog")}
			aria-modal="true"
			data-capture-modal=""
			ref={modalRef}
			role="dialog"
			style={{
				position: "fixed",
				inset: 0,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				background: "rgba(0, 0, 0, 0.6)",
				zIndex: 10,
			}}
		>
			<div
				style={{
					width: "24rem",
					maxWidth: "92vw",
					padding: "0.75rem",
					borderRadius: "0.5rem",
					background: "Canvas",
					color: "CanvasText",
					border: "1px solid GrayText",
				}}
			>
				<Text>{t("cameraDialog")}</Text>
				{phase === "error" ? (
					<div style={{ display: "flex", gap: "0.5rem" }}>
						<Button hierarchy="primary" onClick={retry}>
							{t("retry")}
						</Button>
						<Button hierarchy="tertiary" onClick={() => closeModal(t("cameraClosed"))}>
							{t("close")}
						</Button>
					</div>
				) : phase === "photoReview" && photo !== undefined && photoUrl !== undefined ? (
					<>
						<video
							ref={previewRef}
							muted
							playsInline
							aria-hidden="true"
							tabIndex={-1}
							style={{ display: "none" }}
						/>
						<img
							alt={t("camera")}
							src={photoUrl}
							style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "contain", background: "black" }}
						/>
						<div style={{ display: "flex", gap: "0.5rem" }}>
							<Button
								hierarchy="primary"
								onClick={() => attachFile(photo, "photoAdded", "photoTooLarge")}
								ref={attachRef}
							>
								{t("attachPhoto")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => void takePhoto(true)}>
								{t("retakePhoto")}
							</Button>
							<Button
								hierarchy="tertiary"
								onClick={() => {
									if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
									photoUrlRef.current = undefined;
									setPhoto(undefined);
									setPhotoUrl(undefined);
									setPhase("preview");
								}}
							>
								{t("discardPhoto")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => closeModal(t("cameraClosed"))}>
								{t("close")}
							</Button>
						</div>
					</>
				) : phase === "review" && clip !== undefined ? (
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
								onClick={() => attachFile(clip, "videoAdded", "videoTooLarge")}
								ref={attachRef}
							>
								{t("attachVideo")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => void returnToPreview()}>
								{t("retakeVideo")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => void returnToPreview()}>
								{t("discardVideo")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => closeModal(t("videoDiscarded"))}>
								{t("close")}
							</Button>
						</div>
					</>
				) : (
					<>
						<video
							aria-label={t("camera")}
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
						<Text>{t("previewNotice")}</Text>
						{phase === "preview" && (
							<>
								{deviceSelect("camera", cameras, selectedCam, (id) => void switchDevice("camera", id))}
								{deviceSelect("microphone", mics, selectedMic, (id) => void switchDevice("microphone", id))}
							</>
						)}
						<div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
							{phase === "recording" && (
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
							{phase === "recording" || phase === "finishing" ? (
								<Button
									aria-busy={phase === "finishing"}
									disabled={phase === "finishing"}
									hierarchy="primary"
									onClick={() => stopRecording("user")}
								>
									{t("stopRecording")}
								</Button>
							) : (
								<Button hierarchy="primary" onClick={() => void startRecording()} ref={recordRef}>
									{t("startRecording")}
								</Button>
							)}
							<Button hierarchy="primary" onClick={() => void takePhoto()} ref={snapshotRef}>
								{t("snapshot")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => closeModal(t("cameraClosed"))}>
								{t("close")}
							</Button>
						</div>
					</>
				)}
				<StatusLine {...props} insideModal />
			</div>
		</div>
	);

	return (
		<span style={{ position: "relative", display: "inline-flex" }}>
			{modal ? createPortal(modal, document.body) : null}
			<IconButton
				aria-label={
					phase === "requesting"
						? t("cancelRequest")
						: phase === "error" && error !== undefined
							? `${t(error)} ${t("retry")}`
							: t("camera")
				}
				aria-busy={phase === "requesting"}
				hierarchy="tertiary"
				onClick={onButton}
				ref={buttonRef}
			>
				{phase === "error" ? <ErrorIcon aria-hidden="true" /> : <ImageIcon />}
			</IconButton>
		</span>
	);
}

/** The single status/live region. Rendered in the below slot, or inside the modal while it is open. */
function StatusLine(props: ComposerButtonProps & { readonly insideModal?: boolean }) {
	const hidden = useMobileAppHidden();
	return hidden ? null : <StatusLineEnabled {...props} />;
}

function StatusLineEnabled(props: ComposerButtonProps & { readonly insideModal?: boolean }) {
	const { t } = useMessages(messages);
	const key = keyOf(props.where);
	const { status, download, downloadUrl, downloadable, modalOpen } = useStatus(key);
	const insideModal = props.insideModal ?? false;
	if (insideModal !== modalOpen) return null;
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
