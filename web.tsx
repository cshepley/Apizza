// The Camera control for the composer: a photo, on a deliberate click only. The control opens an anchored preview
// card (role="dialog", not modal, so the status output stays exposed), captures a JPEG, stops every track, and
// attaches the file through the composer's standard attachment path. Nothing is sent or submitted. Iteration 1 is
// photo only; video and a device selector come later.

import { CameraIcon } from "@earendil-works/elanor-icons-react/camera";
import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import { apizzaPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: apizzaPlugin.id("camera"), component: CameraControl });
	composerPart(self, { slot: "below", part: apizzaPlugin.id("status"), component: StatusLine });
	self.contribute(Translations, messages.translations);
});

type Phase = "idle" | "requesting" | "preview" | "error";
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
	| "tabHidden";

const MAX_BYTES = 25_000_000;
const MAX_EDGE = 1920;

/** What a `getUserMedia` refusal means in the plugin's words. */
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

function fileNameOf(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `photo-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.jpg`;
}

type StatusState = {
	readonly status: Status | undefined;
	readonly download: File | undefined;
	readonly downloadUrl: string | undefined;
};

let statusState: StatusState = { status: undefined, download: undefined, downloadUrl: undefined };
const statusListeners = new Set<() => void>();

function setStatusState(next: Partial<StatusState>) {
	statusState = { ...statusState, ...next };
	for (const listener of statusListeners) listener();
}

function useStatusState(): StatusState {
	return useSyncExternalStore(
		(onChange) => {
			statusListeners.add(onChange);
			return () => statusListeners.delete(onChange);
		},
		() => statusState,
		() => statusState,
	);
}

function CameraControl(_props: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const cardRef = useRef<HTMLDivElement>(null);
	const takeRef = useRef<HTMLButtonElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const streamRef = useRef<MediaStream | undefined>(undefined);
	const cancelRef = useRef(false);
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState<ErrorKey | undefined>(undefined);
	const successTimer = useRef<number | undefined>(undefined);

	const stopTracks = useCallback(() => {
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = undefined;
		if (videoRef.current !== null && videoRef.current !== undefined) videoRef.current.srcObject = null;
	}, []);

	const showStatus = useCallback((kind: "status" | "alert", text: string) => {
		setStatusState({ status: { kind, text } });
		if (successTimer.current !== undefined) window.clearTimeout(successTimer.current);
		if (kind === "status") {
			successTimer.current = window.setTimeout(() => setStatusState({ status: undefined }), 6000);
		}
	}, []);

	const closeCard = (announce: string, kind: Status["kind"] = "status") => {
		stopTracks();
		setPhase("idle");
		setError(undefined);
		showStatus(kind, announce);
		buttonRef.current?.focus();
	};

	// Leaving the component releases the camera.
	useEffect(() => () => stopTracks(), [stopTracks]);
	// Tab hidden while the preview is open: close and discard, never attach.
	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden" && phase === "preview") {
				stopTracks();
				setPhase("idle");
				setError(undefined);
				showStatus("alert", t("tabHidden"));
			}
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, [phase, t, stopTracks, showStatus]);
	// Focus the primary action when the preview opens, and feed the stream to the video element that just mounted.
	useEffect(() => {
		if (phase !== "preview") return;
		const video = videoRef.current;
		if (video !== null && video !== undefined && streamRef.current !== undefined) {
			video.srcObject = streamRef.current;
			void video.play().catch(() => {});
		}
		takeRef.current?.focus();
	}, [phase]);
	// A press outside the card closes it, as Cancel does.
	useEffect(() => {
		if (phase !== "preview") return;
		const onPointer = (event: PointerEvent) => {
			const target = event.target as Node;
			if (!cardRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
				stopTracks();
				setPhase("idle");
				setError(undefined);
				showStatus("status", t("cameraClosed"));
				buttonRef.current?.focus();
			}
		};
		document.addEventListener("pointerdown", onPointer);
		return () => document.removeEventListener("pointerdown", onPointer);
	}, [phase, t, stopTracks, showStatus]);

	const open = async () => {
		if (!window.isSecureContext || navigator.mediaDevices?.getUserMedia === undefined) {
			setPhase("error");
			setError(window.isSecureContext ? "unsupported" : "insecure");
			showStatus("alert", t(window.isSecureContext ? "unsupported" : "insecure"));
			return;
		}
		cancelRef.current = false;
		setPhase("requesting");
		setError(undefined);
		showStatus("status", t("waitingPermission"));
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
		} catch (caught) {
			if (cancelRef.current) {
				setPhase("idle");
				return;
			}
			const key = errorKeyOf(caught);
			setPhase("error");
			setError(key);
			showStatus("alert", t(key));
			return;
		}
		if (cancelRef.current) {
			for (const track of stream.getTracks()) track.stop();
			setPhase("idle");
			return;
		}
		streamRef.current = stream;
		setPhase("preview");
		showStatus("status", t("previewReady"));
	};

	const attach = (file: File) => {
		const keepDownload = () => {
			if (statusState.downloadUrl !== undefined) URL.revokeObjectURL(statusState.downloadUrl);
			setStatusState({ download: file, downloadUrl: URL.createObjectURL(file) });
		};
		const fail = (key: ErrorKey) => {
			keepDownload();
			setPhase("error");
			setError(key);
			showStatus("alert", t(key));
		};
		if (file.size > MAX_BYTES) return fail("photoTooLarge");
		const zone = buttonRef.current?.closest("[data-attach-drop]");
		if (zone === null || zone === undefined) return fail("attachUnavailable");
		const data = new DataTransfer();
		data.items.add(file);
		const handled = zone.dispatchEvent(
			new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
		);
		if (handled) return fail("attachUnavailable");
		setStatusState({ download: undefined, downloadUrl: undefined });
		setPhase("idle");
		showStatus("status", t("photoAdded"));
		buttonRef.current?.focus();
	};

	const takePhoto = async () => {
		const video = videoRef.current;
		if (video === null || video === undefined || video.videoWidth === 0) {
			setPhase("error");
			setError("captureFailed");
			showStatus("alert", t("captureFailed"));
			return;
		}
		const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
		const width = Math.max(1, Math.round(video.videoWidth * scale));
		const height = Math.max(1, Math.round(video.videoHeight * scale));
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (ctx === null) {
			setPhase("error");
			setError("captureFailed");
			showStatus("alert", t("captureFailed"));
			return;
		}
		// Mirrored like the preview, so the saved photo matches what the person saw.
		ctx.translate(width, 0);
		ctx.scale(-1, 1);
		ctx.drawImage(video, 0, 0, width, height);
		stopTracks();
		canvas.toBlob(
			(blob) => {
				if (blob === null) {
					setPhase("error");
					setError("captureFailed");
					showStatus("alert", t("captureFailed"));
					return;
				}
				attach(new File([blob], fileNameOf(new Date()), { type: "image/jpeg" }));
			},
			"image/jpeg",
			0.9,
		);
	};

	const onCardKey = (event: React.KeyboardEvent) => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			closeCard(t("cameraClosed"));
		} else if (event.key === "Tab") {
			const buttons = [takeRef.current, cardRef.current?.querySelector<HTMLButtonElement>("[data-cancel]")].filter(
				(b): b is HTMLButtonElement => b !== null && b !== undefined,
			);
			if (buttons.length > 0) {
				event.preventDefault();
				const next = buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length];
				next?.focus();
			}
		}
	};

	const onButton = () => {
		if (phase === "requesting") {
			cancelRef.current = true;
			setPhase("idle");
			return;
		}
		void open();
	};

	const label =
		phase === "requesting"
			? t("cancelRequest")
			: phase === "error" && error !== undefined
				? `${t(error)} ${t("retry")}`
				: t("camera");

	return (
		<span style={{ position: "relative", display: "inline-flex" }}>
			{phase === "preview" && (
				<div
					aria-label={t("camera")}
					aria-modal="false"
					data-photo-card=""
					onKeyDown={onCardKey}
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
					<video
						autoPlay
						muted
						playsInline
						ref={videoRef}
						style={{
							width: "100%",
							aspectRatio: "4 / 3",
							objectFit: "contain",
							background: "black",
							transform: "scaleX(-1)",
						}}
						tabIndex={-1}
					/>
					<Text>{t("previewNotice")}</Text>
					<div style={{ display: "flex", gap: "0.5rem" }}>
						<Button hierarchy="primary" onClick={() => void takePhoto()} ref={takeRef}>
							{t("takePhoto")}
						</Button>
						<Button data-cancel="" hierarchy="tertiary" onClick={() => closeCard(t("cameraClosed"))}>
							{t("cancel")}
						</Button>
					</div>
				</div>
			)}
			<IconButton
				aria-label={label}
				aria-busy={phase === "requesting"}
				hierarchy="tertiary"
				onClick={onButton}
				ref={buttonRef}
			>
				<CameraIcon />
			</IconButton>
		</span>
	);
}

/** The single status/live region, in the composer's below slot. It is the only live region in the page. */
function StatusLine(_props: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const { status, download, downloadUrl } = useStatusState();
	if (status === undefined) return null;
	return (
		<output
			aria-live={status.kind === "alert" ? "assertive" : "polite"}
			role={status.kind === "alert" ? "alert" : "status"}
			style={{
				width: "max-content",
				maxWidth: "min(24rem, 90vw)",
				padding: "0.25rem 0.5rem",
				borderRadius: "0.5rem",
				background: "Canvas",
				color: "CanvasText",
				border: "1px solid GrayText",
			}}
		>
			<Text>
				{status.text}
				{download !== undefined && downloadUrl !== undefined && (
					<>
						{" "}
						<a href={downloadUrl} download={download.name}>
							{t("download")}
						</a>
						<Button
							hierarchy="tertiary"
							onClick={() => {
								URL.revokeObjectURL(downloadUrl);
								setStatusState({ download: undefined, downloadUrl: undefined, status: undefined });
							}}
						>
							{t("dismiss")}
						</Button>
					</>
				)}
			</Text>
		</output>
	);
}
