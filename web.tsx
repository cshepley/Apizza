// The shared capture modal for the composer: one button opens a true modal (role="dialog", aria-modal) with a
// live preview, a snapshot control, and a recording control. Photos and video share one state machine and one
// below-slot live region while closed; while the modal is open, the live region moves inside the modal so
// exactly one live region exists at all times. Nothing is sent or submitted.

import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorIcon, ImageIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type CSSProperties,
	type ReactNode,
	type Ref,
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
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
	| "micDisconnected"
	| "cameraBlockedVideo"
	| "micBlocked"
	| "bothBlocked"
	| "videoBusy"
	| "noDevice"
	| "videoUnsupported"
	| "recorderFailed"
	| "emptyClip"
	| "tooShort"
	| "videoTooLarge"
	| "clipUnreadable";

const MAX_BYTES = 25_000_000;
const MAX_EDGE = 1920;
const POSTER_EDGE = 640;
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

/** Capture a small raw live frame for the review poster, matching the unmirrored recording and attached file. */
function capturePoster(video: HTMLVideoElement | null): string | undefined {
	if (video === null || video.videoWidth === 0 || video.videoHeight === 0) return undefined;
	try {
		const scale = Math.min(1, POSTER_EDGE / Math.max(video.videoWidth, video.videoHeight));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
		canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
		const context = canvas.getContext("2d");
		if (context === null) return undefined;
		context.drawImage(video, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL("image/jpeg", 0.85);
	} catch {
		return undefined;
	}
}

function fileNameOf(now: Date, kind: "photo" | "video", ext: string): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${kind}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${ext}`;
}

/** A local camera glyph keeps the snapshot action recognizable without adding an icon dependency. */
function CameraGlyph() {
	return (
		<svg aria-hidden="true" fill="currentColor" height="1em" viewBox="0 0 24 24" width="1em">
			<path d="M9 3 7.2 6H4a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h16a3 3 0 0 0 3-3V9a3 3 0 0 0-3-3h-3.2L15 3H9Zm3 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
		</svg>
	);
}

function ActionGlyph({
	kind,
}: {
	readonly kind: "record" | "stop" | "attach" | "retry" | "trash" | "play" | "pause" | "warning" | "download";
}) {
	const filled = kind === "record" || kind === "stop" || kind === "attach" || kind === "play" || kind === "pause";
	return (
		<svg
			aria-hidden="true"
			fill={filled ? "currentColor" : "none"}
			height="1.5rem"
			stroke={filled ? "none" : "currentColor"}
			strokeWidth="2"
			viewBox="0 0 24 24"
			width="1.5rem"
		>
			{kind === "record" ? <circle cx="12" cy="12" r="7" /> : null}
			{kind === "stop" ? <rect x="6" y="6" width="12" height="12" rx="2" /> : null}
			{kind === "attach" ? <path d="m5 12 4 4L19 6" /> : null}
			{kind === "retry" ? <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" /> : null}
			{kind === "trash" ? <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" /> : null}
			{kind === "play" ? <path d="m8 5 11 7-11 7V5Z" /> : null}
			{kind === "pause" ? (
				<>
					<rect x="6" y="5" width="4" height="14" rx="1" />
					<rect x="14" y="5" width="4" height="14" rx="1" />
				</>
			) : null}
			{kind === "warning" ? <path d="M12 3 2 21h20L12 3Zm0 6v6m0 3v.01" /> : null}
			{kind === "download" ? <path d="M12 3v12m-5-5 5 5 5-5M4 19h16" /> : null}
		</svg>
	);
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
	const { modalOpen, download, downloadUrl, downloadable } = useStatus(key);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const modalRef = useRef<HTMLDivElement>(null);
	const snapshotRef = useRef<HTMLButtonElement>(null);
	const retakePhotoRef = useRef<HTMLButtonElement>(null);
	const recordRef = useRef<HTMLButtonElement>(null);
	const attachRef = useRef<HTMLButtonElement>(null);
	const closeRef = useRef<HTMLButtonElement>(null);
	const retryRef = useRef<HTMLButtonElement>(null);
	const previewRef = useRef<HTMLVideoElement>(null);
	const reviewRef = useRef<HTMLVideoElement>(null);
	const streamRef = useRef<MediaStream | undefined>(undefined);
	const activeCamRef = useRef<string | undefined>(undefined);
	const activeMicRef = useRef<string | undefined>(undefined);
	const stoppedRef = useRef<WeakSet<MediaStream>>(new WeakSet());
	const cancelRef = useRef(false);
	const hiddenRef = useRef(false);
	const tokenRef = useRef(0);
	const reopeningRef = useRef(false);
	const previewFocusRef = useRef<"snapshot" | "record">("snapshot");
	const photoFocusRef = useRef<"attach" | "retake">("attach");
	const phaseRef = useRef<Phase>("idle");
	const errorReturnPhase = useRef<Phase>("idle");
	const recorderRef = useRef<MediaRecorder | undefined>(undefined);
	const chunksRef = useRef<Blob[]>([]);
	const startedAtRef = useRef(0);
	const intervalRef = useRef<number | undefined>(undefined);
	const firedRef = useRef(false);
	const milestoneRef = useRef(false);
	const clipUrlRef = useRef<string | undefined>(undefined);
	const reviewActiveRef = useRef(false);
	const posterUrlRef = useRef<string | undefined>(undefined);
	const photoUrlRef = useRef<string | undefined>(undefined);
	const [mirrored, setMirrored] = useState(true);
	const previewAspectRef = useRef(4 / 3);
	const [previewAspect, setPreviewAspect] = useState(4 / 3);
	const [photoAspect, setPhotoAspect] = useState(4 / 3);
	const [clipAspect, setClipAspect] = useState(4 / 3);
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState<ErrorKey | undefined>(undefined);
	const [capturing, setCapturing] = useState(false);
	const [elapsed, setElapsed] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [clip, setClip] = useState<File | undefined>(undefined);
	const [clipUrl, setClipUrl] = useState<string | undefined>(undefined);
	const [posterUrl, setPosterUrl] = useState<string | undefined>(undefined);
	const [photo, setPhoto] = useState<File | undefined>(undefined);
	const [photoUrl, setPhotoUrl] = useState<string | undefined>(undefined);
	const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
	const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
	const [selectedCam, setSelectedCam] = useState<string | undefined>(undefined);
	const [selectedMic, setSelectedMic] = useState<string | undefined>(undefined);
	const [audioReady, setAudioReady] = useState(false);
	const successTimer = useRef<number | undefined>(undefined);
	const wasModalOpenRef = useRef(false);
	phaseRef.current = phase;

	const stopTracks = useCallback(() => {
		if (streamRef.current !== undefined) stoppedRef.current.add(streamRef.current);
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = undefined;
		activeCamRef.current = undefined;
		activeMicRef.current = undefined;
		setAudioReady(false);
		if (previewRef.current !== null && previewRef.current !== undefined) previewRef.current.srcObject = null;
	}, []);

	const releaseClipUrl = useCallback(() => {
		reviewActiveRef.current = false;
		if (clipUrlRef.current !== undefined) URL.revokeObjectURL(clipUrlRef.current);
		clipUrlRef.current = undefined;
		setClipUrl(undefined);
	}, []);

	const updatePoster = useCallback((url: string | undefined) => {
		posterUrlRef.current = url;
		setPosterUrl(url);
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
			if (phaseRef.current !== "error") errorReturnPhase.current = phaseRef.current;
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
		},
		[key, showStatus, t],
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
			cancelRef.current = true;
			reopeningRef.current = false;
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
			releaseClipUrl();
			updatePoster(undefined);
			if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
			photoUrlRef.current = undefined;
			setClip(undefined);
			setPhoto(undefined);
			setPhotoUrl(undefined);
			setPlaying(false);
			setPhase("idle");
			setError(undefined);
			previewFocusRef.current = "snapshot";
			writeStatus(key, {
				modalOpen: false,
				download: undefined,
				downloadUrl: undefined,
				downloadable: false,
			});
			showStatus(kind, announce, ttl);
			buttonRef.current?.focus();
		},
		[stopTracks, showStatus, key, releaseClipUrl, updatePoster],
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
			releaseClipUrl();
			updatePoster(undefined);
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
		[key, stopTracks, releaseClipUrl, updatePoster],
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
		setAudioReady(audioTrack !== undefined);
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

	// Restore focus after the root's inert state has been removed by the preceding effect.
	useEffect(() => {
		if (wasModalOpenRef.current && !modalOpen) buttonRef.current?.focus();
		wasModalOpenRef.current = modalOpen;
	}, [modalOpen]);

	// Tab hidden invalidates every open operation and every open modal state, including errors.
	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				hiddenRef.current = true;
				if (modalOpen) closeModal(t("tabHidden"), "alert");
			} else {
				hiddenRef.current = false;
			}
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, [modalOpen, t, closeModal]);

	// Focus the committed view, not a button from the view that is about to unmount.
	useEffect(() => {
		if (!modalOpen) return;
		if (phase === "photoReview" && photoUrl === undefined) return;
		if (phase === "requesting") {
			closeRef.current?.focus();
			return;
		}
		if (phase === "error") {
			retryRef.current?.focus();
			return;
		}
		if (phase === "preview" || phase === "photoReview") {
			const video = previewRef.current;
			if (video !== null && video !== undefined && streamRef.current !== undefined) {
				video.srcObject = streamRef.current;
				void video.play().catch(() => {});
			}
		}
		if (phase === "preview") {
			const target = previewFocusRef.current === "record" ? recordRef.current : snapshotRef.current;
			target?.focus();
			previewFocusRef.current = "snapshot";
		}
		if (phase === "photoReview") {
			const target = photoFocusRef.current === "retake" ? retakePhotoRef.current : attachRef.current;
			target?.focus();
		}
		if (phase === "review") attachRef.current?.focus();
	}, [phase, modalOpen, photoUrl]);

	// Prepare the review frame through native events as well as React's render. This covers metadata that
	// arrives before the effect and unknown-duration MediaRecorder WebM without starting audio.
	useEffect(() => {
		const video = reviewRef.current;
		if (video === null || clipUrl === undefined || phase !== "review") return;
		const prepare = () => {
			if (phaseRef.current !== "review" || !video.paused) return;
			const target =
				Number.isFinite(video.duration) && video.duration > 0 ? Math.min(0.05, video.duration / 2) : 0.01;
			if (video.readyState >= 1 && (video.currentTime === 0 || video.readyState < 2)) {
				video.currentTime = target;
			}
			video.pause();
		};
		const events = ["loadedmetadata", "loadeddata", "canplay", "durationchange", "seeked"] as const;
		for (const event of events) video.addEventListener(event, prepare);
		prepare();
		return () => {
			for (const event of events) video.removeEventListener(event, prepare);
		};
	}, [clipUrl, phase]);

	// Document-level key handling while the modal is open (capture phase), so Esc/Tab cannot escape it.
	useEffect(() => {
		if (!modalOpen) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				if (phase === "recording" || phase === "finishing" || phase === "review") {
					closeModal(t("videoDiscarded"));
				} else if (phase === "photoReview") {
					closeModal(t("photoClosed"));
				} else {
					closeModal(t("cameraClosed"));
				}
			} else if (event.key === "Tab") {
				event.preventDefault();
				event.stopPropagation();
				const controls = Array.from(
					modalRef.current?.querySelectorAll<HTMLElement>(
						'button:not([disabled]), select:not([disabled]), a[href]:not([tabindex="-1"])',
					) ?? [],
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
	}, [phase, t, closeModal, modalOpen]);

	// A camera unplugged while the modal is open: a track ending we did not cause, or the device vanishing.
	useEffect(() => {
		if (phase !== "preview" && phase !== "recording" && phase !== "photoReview") return;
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
			releaseClipUrl();
			updatePoster(undefined);
			if (phase === "photoReview") {
				if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
				photoUrlRef.current = undefined;
				setPhoto(undefined);
				setPhotoUrl(undefined);
			}
			setClip(undefined);
			setPlaying(false);
			fail("cameraDisconnected");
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
	}, [phase, stopTracks, listDevices, fail, releaseClipUrl, updatePoster]);

	// Backdrop clicks do not close the modal; only the Close button and Escape do.

	type Request = { readonly stream: MediaStream } | { readonly key: ErrorKey };
	const requestStream = async (
		camId?: string,
		micId?: string,
		videoOnly = true,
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
		// Retry must never leave an older camera/audio stream alive alongside the new request.
		stopTracks();
		if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
		const oldRecorder = recorderRef.current;
		if (oldRecorder !== undefined) {
			oldRecorder.onstop = null;
			oldRecorder.ondataavailable = null;
			oldRecorder.onerror = null;
			if (oldRecorder.state !== "inactive") oldRecorder.stop();
		}
		recorderRef.current = undefined;
		reviewRef.current?.pause();
		releaseClipUrl();
		updatePoster(undefined);
		if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
		photoUrlRef.current = undefined;
		setClip(undefined);
		setPhoto(undefined);
		setPhotoUrl(undefined);
		setPlaying(false);
		// A new capture revokes any earlier download and opens the shared modal immediately.
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false, modalOpen: true });
		cancelRef.current = false;
		hiddenRef.current = false;
		reopeningRef.current = false;
		previewFocusRef.current = "snapshot";
		photoFocusRef.current = "attach";
		const token = ++tokenRef.current;
		setPhase("requesting");
		setError(undefined);
		showStatus("status", t("waitingPermission"));
		const result = await requestStream(undefined, undefined, true);
		if (result === undefined) {
			if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) {
				setPhase("idle");
				writeStatus(key, { modalOpen: false });
			}
			return;
		}
		if ("key" in result) {
			if (token === tokenRef.current && !cancelRef.current && !hiddenRef.current) fail(result.key);
			return;
		}
		if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) {
			for (const track of result.stream.getTracks()) track.stop();
			setPhase("idle");
			writeStatus(key, { modalOpen: false });
			return;
		}
		assignStream(result.stream);
		setPhase("preview");
		writeStatus(key, { modalOpen: true });
		showStatus("status", t("previewReady"));
		void listDevices();
	};

	const switchDevice = async (kind: "camera" | "microphone", deviceId: string) => {
		const previousCam = activeCamRef.current ?? selectedCam;
		const previousMic = activeMicRef.current ?? selectedMic;
		const hadAudio = (streamRef.current?.getAudioTracks().length ?? 0) > 0;
		const camId = kind === "camera" ? (deviceId === "" ? undefined : deviceId) : previousCam;
		const micId = kind === "microphone" ? (deviceId === "" ? undefined : deviceId) : previousMic;
		const includeAudio = hadAudio || kind === "microphone";
		const token = ++tokenRef.current;
		cancelRef.current = false;
		reopeningRef.current = true;
		previewFocusRef.current = "snapshot";
		stopTracks();
		setPhase("requesting");
		setError(undefined);
		showStatus("status", t("openingCamera"));
		const result = await requestStream(
			camId,
			micId,
			!includeAudio,
			true,
			kind === "microphone" ? "micDisconnected" : "cameraDisconnected",
		);
		if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) {
			if (result !== undefined && "stream" in result) {
				for (const track of result.stream.getTracks()) track.stop();
			}
			return;
		}
		if (result !== undefined && "stream" in result) {
			assignStream(result.stream);
			if (deviceId !== "") {
				if (kind === "camera") setSelectedCam(deviceId);
				else setSelectedMic(deviceId);
			}
			setPhase("preview");
			const label =
				kind === "camera"
					? cameras.find((device) => device.deviceId === deviceId)?.label || t("browserDefault")
					: mics.find((device) => device.deviceId === deviceId)?.label || t("browserDefault");
			showStatus("status", t(kind === "camera" ? "deviceChanged" : "micChanged", label));
			return;
		}
		// Restore the previous devices without requesting audio that was not active before the switch.
		const back = await requestStream(previousCam, previousMic, !hadAudio, true);
		if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) {
			if (back !== undefined && "stream" in back) {
				for (const track of back.stream.getTracks()) track.stop();
			}
			return;
		}
		if (back !== undefined && "stream" in back) {
			assignStream(back.stream);
			setPhase("preview");
			if (result !== undefined && "key" in result) previewError(result.key);
			return;
		}
		activeCamRef.current = undefined;
		activeMicRef.current = undefined;
		setSelectedCam(undefined);
		setSelectedMic(undefined);
		if (result !== undefined && "key" in result) fail(result.key);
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
		releaseClipUrl();
		updatePoster(undefined);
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

	const updatePreviewAspect = (video: HTMLVideoElement) => {
		const aspect = video.videoWidth / video.videoHeight;
		if (Number.isFinite(aspect) && aspect > 0) {
			previewAspectRef.current = aspect;
			setPreviewAspect(aspect);
		}
	};

	const takePhoto = async (force = false) => {
		if ((!force && phase !== "preview") || (force && phase !== "photoReview") || capturing) return;
		photoFocusRef.current = force ? "retake" : "attach";
		const video = previewRef.current;
		if (video === null || video === undefined || video.videoWidth === 0) return fail("captureFailed");
		const token = ++tokenRef.current;
		setCapturing(true);
		const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
		const width = Math.max(1, Math.round(video.videoWidth * scale));
		const height = Math.max(1, Math.round(video.videoHeight * scale));
		setPhotoAspect(width / height);
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (ctx === null) {
			setCapturing(false);
			return fail("captureFailed");
		}
		// The live preview may use a selfie-style mirror, but the saved JPEG
		// must preserve the camera's raw horizontal orientation.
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
				setError(undefined);
				setPhoto(file);
				setPhotoUrl(url);
				setCapturing(false);
				setPhase("photoReview");
				showStatus("status", t(force ? "photoRetaken" : "photoCaptured"));
			},
			"image/jpeg",
			0.9,
		);
	};

	const startRecording = async () => {
		if (phase !== "preview") return;
		updatePoster(undefined);
		const mimeType = probeMimeType();
		if (mimeType === undefined) return previewError("videoUnsupported");
		if (!audioReady) {
			const result = await requestAudioOnly();
			if (!result) return; // The failure already announced; the preview stays usable.
		}
		if (streamRef.current === undefined) return;
		setClipAspect(previewAspectRef.current);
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
				updatePoster(undefined);
				return fail("tooShort");
			}
			if (blob.size === 0) {
				updatePoster(undefined);
				return fail("emptyClip");
			}
			const file = new File([blob], fileNameOf(new Date(), "video", mimeType.includes("mp4") ? "mp4" : "webm"), {
				type: mimeType,
			});
			releaseClipUrl();
			const url = URL.createObjectURL(file);
			clipUrlRef.current = url;
			reviewActiveRef.current = true;
			setClipUrl(url);
			updatePoster(posterUrlRef.current);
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
			fail("recorderFailed");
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
		setError(undefined);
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
		const token = tokenRef.current;
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio:
					selectedMic === undefined
						? { echoCancellation: true, noiseSuppression: true }
						: { deviceId: { exact: selectedMic }, echoCancellation: true, noiseSuppression: true },
			});
		} catch (caught) {
			if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) return false;
			if ((caught instanceof DOMException || caught instanceof Error) && caught.name === "NotAllowedError") {
				const denied = await permissionDenied();
				if (token === tokenRef.current && !cancelRef.current && !hiddenRef.current) {
					previewError(denied ?? "bothBlocked");
				}
				return false;
			}
			previewError(videoErrorKeyOf(caught));
			return false;
		}
		if (token !== tokenRef.current || cancelRef.current || hiddenRef.current || streamRef.current === undefined) {
			for (const track of stream.getTracks()) track.stop();
			return false;
		}
		const audioTrack = stream.getAudioTracks()[0];
		if (audioTrack === undefined) {
			for (const track of stream.getTracks()) track.stop();
			previewError("noDevice");
			return false;
		}
		const videoTracks = streamRef.current.getVideoTracks();
		for (const track of streamRef.current.getAudioTracks()) track.stop();
		const merged = new MediaStream([...videoTracks, audioTrack]);
		for (const track of stream.getTracks()) {
			if (track !== audioTrack) track.stop();
		}
		assignStream(merged);
		void listDevices();
		return true;
	}

	const stopRecording = (reason: "user" | "cap") => {
		if (recorderRef.current === undefined || recorderRef.current.state !== "recording") return;
		if (intervalRef.current !== undefined) window.clearInterval(intervalRef.current);
		// Capture before stopping the live tracks so the review has an immediate, local poster frame.
		updatePoster(capturePoster(previewRef.current));
		recorderRef.current.stop();
		stopTracks();
		setPhase("finishing");
		showStatus("status", t(reason === "cap" ? "recordingLimit" : "finishing"));
	};

	const returnToPreview = async (kind: "retake" | "discard") => {
		reviewRef.current?.pause();
		stopTracks();
		releaseClipUrl();
		updatePoster(undefined);
		setClip(undefined);
		setPlaying(false);
		cancelRef.current = false;
		reopeningRef.current = true;
		previewFocusRef.current = kind === "retake" ? "record" : "snapshot";
		const token = ++tokenRef.current;
		setPhase("requesting");
		setError(undefined);
		writeStatus(key, { modalOpen: true });
		showStatus("status", t("openingCamera"));
		const result = await requestStream(selectedCam, undefined, true);
		if (result === undefined) {
			if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) {
				setPhase("idle");
				writeStatus(key, { modalOpen: false });
			}
			return;
		}
		if ("key" in result) {
			if (token === tokenRef.current && !cancelRef.current && !hiddenRef.current) fail(result.key);
			return;
		}
		if (token !== tokenRef.current || cancelRef.current || hiddenRef.current) {
			for (const track of result.stream.getTracks()) track.stop();
			setPhase("idle");
			writeStatus(key, { modalOpen: false });
			return;
		}
		assignStream(result.stream);
		if (selectedCam !== undefined) setSelectedCam(selectedCam);
		setPhase("preview");
		showStatus("status", t(kind === "retake" ? "videoRetaken" : "videoDiscardedPreview"));
		void listDevices();
	};

	const discardRecording = () => {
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
		void returnToPreview("discard");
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
				if (reviewActiveRef.current && phaseRef.current === "review") fail("clipUnreadable");
			}
		} else {
			video.pause();
			setPlaying(false);
		}
	};

	const retry = () => {
		const previous = errorReturnPhase.current;
		writeStatus(key, { status: undefined, download: undefined, downloadUrl: undefined, downloadable: false });
		setError(undefined);
		if ((previous === "photoReview" && photo !== undefined) || (previous === "review" && clip !== undefined)) {
			setPhase(previous);
			return;
		}
		void open();
	};

	const onButton = () => {
		if (phase === "requesting") {
			closeModal(t("cameraClosed"));
			return;
		}
		void open();
	};

	const deviceSelect = (
		kind: "camera" | "microphone",
		devices: MediaDeviceInfo[],
		selected: string | undefined,
		onPick: (id: string) => void,
	) => {
		if (devices.length < 2 || !devices.some((device) => device.label)) return null;
		return (
			<div data-device-controls={kind} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", width: "100%" }}>
				<label
					htmlFor={`${key}-${kind}`}
					style={{ display: "flex", flexDirection: "column", gap: "0.15rem", flex: "1 1 8rem", minWidth: 0 }}
				>
					<span style={{ fontSize: "11px", color: "GrayText" }}>
						{t(kind === "camera" ? "cameraLabel" : "micLabel")}
					</span>
					<select
						id={`${key}-${kind}`}
						onChange={(event) => void onPick(event.target.value)}
						value={selected ?? ""}
						style={{
							width: "100%",
							maxWidth: "100%",
							height: "28px",
							fontSize: "12px",
							padding: "0 0.25rem",
							borderRadius: "6px",
							border: "1px solid GrayText",
							background: "Canvas",
							color: "CanvasText",
						}}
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
		);
	};

	const roundButton = (
		variant: "camera" | "record" | "stop" | "attach" | "retry" | "trash",
		label: string,
		onClick: () => void,
		ref?: Ref<HTMLButtonElement>,
		disabled = false,
	) => {
		const background =
			variant === "attach" || variant === "stop"
				? variant === "attach"
					? "#2563eb"
					: "#111827"
				: variant === "record"
					? "#fee2e2"
					: variant === "camera" || variant === "retry"
						? "#eff6ff"
						: "#f3f4f6";
		const color =
			variant === "attach" || variant === "stop"
				? "white"
				: variant === "record"
					? "#dc2626"
					: variant === "trash"
						? "#4b5563"
						: "#2563eb";
		return (
			<button
				aria-label={label}
				disabled={disabled}
				onClick={onClick}
				ref={ref}
				title={label}
				type="button"
				style={{
					width: "56px",
					height: "56px",
					flex: "0 0 56px",
					borderRadius: "50%",
					border: "1px solid GrayText",
					background,
					color,
					display: "grid",
					placeItems: "center",
					cursor: disabled ? "default" : "pointer",
					opacity: disabled ? 0.35 : 1,
				}}
			>
				{variant === "camera" ? <CameraGlyph /> : <ActionGlyph kind={variant} />}
			</button>
		);
	};
	const footer = (left: ReactNode, center: ReactNode, right: ReactNode) => (
		<div
			data-capture-footer=""
			style={{
				display: "flex",
				justifyContent: "center",
				alignItems: "center",
				gap: "1rem",
				flexWrap: "nowrap",
				padding: "0.75rem 0 0.25rem",
			}}
		>
			{left}
			{center}
			{right}
		</div>
	);

	const errorCopy = (key: ErrorKey | undefined): [string, string] => {
		switch (key) {
			case "attachUnavailable":
				return [t("attachError"), t("attachHint")];
			case "photoTooLarge":
			case "videoTooLarge":
				return [t("fileTooLarge"), t("downloadHint")];
			case "tooShort":
				return [t("clipTooShort"), t("recordLonger")];
			case "permissionBlocked":
			case "cameraBlockedVideo":
				return [t("cameraBlocked"), t("allowCamera")];
			case "micBlocked":
				return [t("micBlockedTitle"), t("allowMic")];
			case "bothBlocked":
				return [t("cameraMicBlocked"), t("allowCameraMic")];
			case "videoUnsupported":
				return [t("videoUnsupportedTitle"), t("snapshotsAvailable")];
			case "videoBusy":
				return [t("deviceBusy"), t("closeOtherApps")];
			case "noDevice":
				return [t("deviceUnavailable"), t("connectDevice")];
			case "micDisconnected":
				return [t("micDisconnectedTitle"), t("checkMic")];
			case "cameraDisconnected":
				return [t("cameraDisconnectedTitle"), t("checkCamera")];
			case "clipUnreadable":
				return [t("clipUnreadableTitle"), t("clipUnreadableHint")];
			case "recorderFailed":
			case "emptyClip":
				return [t("recordingError"), t("tryAgain")];
			default:
				return [t("captureError"), t("tryAgain")];
		}
	};
	const [errorTitle, errorHint] = errorCopy(error);
	const closeCurrent = () => {
		if (phase === "requesting") {
			onButton();
		} else if (phase === "photoReview") {
			closeModal(t("photoClosed"));
		} else if (phase === "recording" || phase === "finishing" || phase === "review") {
			closeModal(t("videoDiscarded"));
		} else {
			closeModal(t("cameraClosed"));
		}
	};
	const canDiscardError =
		(errorReturnPhase.current === "photoReview" && photo !== undefined) ||
		(errorReturnPhase.current === "review" && clip !== undefined);
	const discardError = () => {
		if (errorReturnPhase.current === "photoReview") {
			if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
			photoUrlRef.current = undefined;
			setPhoto(undefined);
			setPhotoUrl(undefined);
			previewFocusRef.current = "snapshot";
			setPhase("preview");
			showStatus("status", t("photoDiscarded"));
		} else {
			void returnToPreview("discard");
		}
	};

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
					width: "min(384px, calc(100vw - 16px))",
					maxHeight: "calc(100dvh - 16px)",
					overflow: "auto",
					padding: "0.75rem",
					borderRadius: "0.75rem",
					background: "Canvas",
					color: "CanvasText",
					border: "1px solid GrayText",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
					<Text>{t("cameraDialog")}</Text>
					<button
						aria-label={t("closeCamera")}
						onClick={closeCurrent}
						ref={closeRef}
						title={t("closeCamera")}
						type="button"
						style={{
							border: 0,
							background: "transparent",
							color: "CanvasText",
							cursor: "pointer",
							minWidth: "44px",
							minHeight: "44px",
							display: "grid",
							placeItems: "center",
						}}
					>
						<svg
							aria-hidden="true"
							fill="none"
							height="1.4rem"
							stroke="currentColor"
							strokeWidth="2"
							viewBox="0 0 24 24"
							width="1.4rem"
						>
							<path d="m6 6 12 12M18 6 6 18" />
						</svg>
					</button>
				</div>
				{phase === "requesting" ? (
					<div
						style={{
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							gap: "0.75rem",
							minHeight: "12rem",
							justifyContent: "center",
						}}
					>
						<div
							aria-hidden="true"
							style={{
								width: "28px",
								height: "28px",
								border: "3px solid #dbeafe",
								borderTopColor: "#2563eb",
								borderRadius: "50%",
							}}
						/>
						<Text>{reopeningRef.current ? t("openingCamera") : t("waitingPermission")}</Text>
						{footer(
							roundButton("camera", t("takePhoto"), () => undefined, undefined, true),
							roundButton("record", t("startRecording"), () => undefined, undefined, true),
							roundButton("trash", t("discard"), () => undefined, undefined, true),
						)}
					</div>
				) : phase === "error" ? (
					<div
						data-error-panel=""
						style={{
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							gap: "0.5rem",
							minHeight: "12rem",
							justifyContent: "center",
							textAlign: "center",
						}}
					>
						<div
							aria-hidden="true"
							style={{
								width: "48px",
								height: "48px",
								borderRadius: "50%",
								background: "#fef3c7",
								color: "#b45309",
								display: "grid",
								placeItems: "center",
							}}
						>
							<ActionGlyph kind="warning" />
						</div>
						<Text style={{ fontWeight: 650 }}>{errorTitle}</Text>
						<Text>{errorHint}</Text>
						{downloadable && download !== undefined && downloadUrl !== undefined ? (
							<a
								href={downloadUrl}
								download={download.name}
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: "0.25rem",
									padding: "0.25rem 0.6rem",
									borderRadius: "999px",
									background: "#eff6ff",
									color: "#2563eb",
									textDecoration: "none",
									fontSize: "12px",
								}}
							>
								<ActionGlyph kind="download" />
								{t("download")}
							</a>
						) : null}
						{footer(
							roundButton("camera", t("takePhoto"), () => undefined, undefined, true),
							roundButton("retry", t("retry"), retry, retryRef),
							canDiscardError
								? roundButton(
										"trash",
										errorReturnPhase.current === "photoReview" ? t("discardPhoto") : t("discardVideo"),
										discardError,
									)
								: roundButton("trash", t("discard"), () => undefined, undefined, true),
						)}
					</div>
				) : phase === "photoReview" && photo !== undefined && photoUrl !== undefined ? (
					<>
						<div style={{ position: "relative" }}>
							<img
								alt={t("capturedPhoto")}
								src={photoUrl}
								style={{
									width: "100%",
									aspectRatio: photoAspect,
									objectFit: "cover",
									background: "black",
									borderRadius: "0.5rem",
								}}
							/>
							<video
								ref={previewRef}
								data-live-pip=""
								autoPlay
								muted
								playsInline
								aria-hidden="true"
								tabIndex={-1}
								style={{
									position: "absolute",
									right: "8px",
									bottom: "8px",
									width: "clamp(72px, 24%, 96px)",
									aspectRatio: previewAspect,
									objectFit: "cover",
									background: "black",
									border: "1.5px solid rgba(255,255,255,.75)",
									borderRadius: "10px",
									boxShadow: "0 2px 8px rgba(0,0,0,.35)",
									transform: mirrored ? "scaleX(-1)" : undefined,
									pointerEvents: "none",
								}}
							/>
						</div>
						{footer(
							roundButton("camera", t("retakePhoto"), () => void takePhoto(true), retakePhotoRef),
							roundButton(
								"attach",
								t("attachPhoto"),
								() => attachFile(photo, "photoAdded", "photoTooLarge"),
								attachRef,
							),
							roundButton("trash", t("discardPhoto"), () => {
								if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
								photoUrlRef.current = undefined;
								setPhoto(undefined);
								setPhotoUrl(undefined);
								previewFocusRef.current = "snapshot";
								setPhase("preview");
								showStatus("status", t("photoDiscarded"));
							}),
						)}
					</>
				) : phase === "review" && clip !== undefined ? (
					<>
						<div style={{ position: "relative" }}>
							{/* The review clip is the user's own unsent recording; no caption track applies. */}
							{/* biome-ignore lint/a11y/useMediaCaption: a private preview clip; no caption track applies */}
							<video
								aria-label={t("recordedClip")}
								ref={reviewRef}
								src={clipUrl}
								poster={posterUrl}
								playsInline
								preload="auto"
								onError={() => {
									if (reviewActiveRef.current && phaseRef.current === "review") fail("clipUnreadable");
								}}
								onEnded={(event) => {
									event.currentTarget.currentTime = 0;
									setPlaying(false);
								}}
								style={{
									width: "100%",
									aspectRatio: clipAspect,
									objectFit: "cover",
									background: "black",
									borderRadius: "0.5rem",
								}}
								tabIndex={-1}
							/>
							<button
								aria-label={playing ? t("pausePreview") : t("playPreview")}
								onClick={() => void togglePlay()}
								title={playing ? t("pausePreview") : t("playPreview")}
								type="button"
								style={{
									position: "absolute",
									left: "50%",
									top: "50%",
									transform: "translate(-50%, -50%)",
									width: "54px",
									height: "54px",
									borderRadius: "50%",
									border: 0,
									background: "rgba(17,24,39,.66)",
									color: "white",
									display: "grid",
									placeItems: "center",
									cursor: "pointer",
								}}
							>
								<ActionGlyph kind={playing ? "pause" : "play"} />
							</button>
						</div>
						{footer(
							roundButton("camera", t("retakeVideo"), () => void returnToPreview("retake")),
							roundButton(
								"attach",
								t("attachVideo"),
								() => attachFile(clip, "videoAdded", "videoTooLarge"),
								attachRef,
							),
							roundButton("trash", t("discardVideo"), () => void returnToPreview("discard")),
						)}
					</>
				) : (
					<>
						<div style={{ position: "relative" }}>
							<video
								aria-label={t("cameraDialog")}
								autoPlay
								muted
								playsInline
								ref={previewRef}
								onLoadedMetadata={(event) => updatePreviewAspect(event.currentTarget)}
								style={{
									width: "100%",
									aspectRatio: previewAspect,
									objectFit: "cover",
									background: "black",
									borderRadius: "0.5rem",
									transform: mirrored ? "scaleX(-1)" : undefined,
								}}
								tabIndex={-1}
							/>
							{phase === "recording" ? (
								<span
									aria-hidden="true"
									style={{
										position: "absolute",
										left: "0.75rem",
										top: "0.75rem",
										display: "inline-flex",
										alignItems: "center",
										gap: "0.25rem",
										color: "white",
										background: "rgba(17,24,39,.66)",
										padding: "0.2rem 0.4rem",
										borderRadius: "0.25rem",
									}}
								>
									<span
										style={{ width: "0.6rem", height: "0.6rem", borderRadius: "50%", background: "red" }}
									/>
									<Text aria-hidden="true">{`0:${String(Math.floor(elapsed / 1000)).padStart(2, "0")} of 0:30`}</Text>
								</span>
							) : null}
						</div>
						{phase === "preview" && error === undefined ? (
							<>
								{deviceSelect("camera", cameras, selectedCam, (id) => void switchDevice("camera", id))}
								{deviceSelect("microphone", mics, selectedMic, (id) => void switchDevice("microphone", id))}
							</>
						) : null}
						{phase === "preview" && error !== undefined ? (
							<div
								data-preview-error=""
								style={{
									display: "flex",
									alignItems: "center",
									gap: "0.5rem",
									padding: "0.5rem",
									borderRadius: "0.5rem",
									background: "#fef3c7",
									color: "#92400e",
									marginTop: "0.5rem",
								}}
							>
								<ActionGlyph kind="warning" />
								<div>
									<Text style={{ fontWeight: 650, fontSize: "13px" }}>{errorTitle}</Text>
									<Text style={{ fontSize: "12px" }}>{errorHint}</Text>
								</div>
							</div>
						) : null}
						{footer(
							roundButton("camera", t("takePhoto"), () => void takePhoto(), snapshotRef, phase !== "preview"),
							phase === "recording" || phase === "finishing"
								? roundButton(
										"stop",
										t("stopRecording"),
										() => stopRecording("user"),
										undefined,
										phase === "finishing",
									)
								: roundButton("record", t("startRecording"), () => void startRecording(), recordRef),
							roundButton(
								"trash",
								phase === "preview" ? t("discard") : t("discardVideo"),
								discardRecording,
								undefined,
								phase === "preview",
							),
						)}
					</>
				)}
				<StatusLine {...props} insideModal quiet />
			</div>
		</div>
	);

	return (
		<span style={{ position: "relative", display: "inline-flex" }}>
			{modal ? createPortal(modal, document.body) : null}
			<IconButton
				aria-label={phase === "error" && error !== undefined ? `${t(error)} ${t("retry")}` : t("camera")}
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
function StatusLine(props: ComposerButtonProps & { readonly insideModal?: boolean; readonly quiet?: boolean }) {
	const hidden = useMobileAppHidden();
	return hidden ? null : <StatusLineEnabled {...props} />;
}

function StatusLineEnabled(props: ComposerButtonProps & { readonly insideModal?: boolean; readonly quiet?: boolean }) {
	const { t } = useMessages(messages);
	const key = keyOf(props.where);
	const { status, download, downloadUrl, downloadable, modalOpen } = useStatus(key);
	const insideModal = props.insideModal ?? false;
	const quiet = props.quiet ?? false;
	if (insideModal !== modalOpen) return null;
	const statusStyle: CSSProperties =
		status === undefined || quiet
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
			{!quiet && status?.kind === "alert" && (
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
			{!quiet && downloadable && download !== undefined && downloadUrl !== undefined && (
				<a href={downloadUrl} download={download.name}>
					{t("download")}
				</a>
			)}
		</div>
	);
}
