// The Camera control for the composer: a photo, on a deliberate click only. The control opens an anchored preview
// card (role="dialog", not modal), captures a JPEG, stops every track, and attaches the file through the composer's
// standard attachment path. Nothing is sent or submitted. Iteration 1 is photo only; video comes later.
// Status lives in the composer's below slot, scoped per composer, as exactly one live region.

import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorIcon, ImageIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import { useMobileAppHidden } from "./mobile.ts";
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
	| "tabHidden"
	| "cameraDisconnected";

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

function CameraControl(props: ComposerButtonProps) {
	// The phone app has its own Photos picker; browser tabs keep the camera control at every width.
	const hidden = useMobileAppHidden();
	return hidden ? null : <CameraControlEnabled {...props} />;
}

function CameraControlEnabled(props: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const key = keyOf(props.where);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const cardRef = useRef<HTMLDivElement>(null);
	const takeRef = useRef<HTMLButtonElement>(null);
	const selectRef = useRef<HTMLSelectElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const streamRef = useRef<MediaStream | undefined>(undefined);
	const activeRef = useRef<string | undefined>(undefined);
	const stoppedRef = useRef<WeakSet<MediaStream>>(new WeakSet());
	const [mirrored, setMirrored] = useState(true);
	const cancelRef = useRef(false);
	const hiddenRef = useRef(false);
	const tokenRef = useRef(0);
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState<ErrorKey | undefined>(undefined);
	const [capturing, setCapturing] = useState(false);
	const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
	const [selected, setSelected] = useState<string | undefined>(undefined);
	const successTimer = useRef<number | undefined>(undefined);

	const listDevices = useCallback(async () => {
		try {
			const all = await navigator.mediaDevices.enumerateDevices();
			const inputs = all.filter((device) => device.kind === "videoinput");
			setDevices(inputs);
			if (inputs.length > 0 && !inputs.some((device) => device.deviceId === activeRef.current)) {
				setSelected(inputs[0]!.deviceId);
			}
		} catch {
			setDevices([]);
		}
	}, []);

	const assignStream = useCallback((stream: MediaStream) => {
		streamRef.current = stream;
		const video = videoRef.current;
		if (video !== null && video !== undefined) {
			video.srcObject = stream;
			void video.play().catch(() => {});
		}
		const settings = stream.getVideoTracks()[0]?.getSettings();
		setMirrored(settings?.facingMode !== "environment");
		activeRef.current = settings?.deviceId || undefined;
		if (settings?.deviceId) setSelected(settings.deviceId);
	}, []);

	const stopTracks = useCallback(() => {
		if (streamRef.current !== undefined) stoppedRef.current.add(streamRef.current);
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = undefined;
		activeRef.current = undefined;
		if (videoRef.current !== null && videoRef.current !== undefined) videoRef.current.srcObject = null;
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
			setCapturing(false);
			setPhase("error");
			setError(statusKey);
			if (download !== undefined) {
				writeStatus(key, {
					download,
					downloadUrl: URL.createObjectURL(download),
					downloadable: statusKey === "attachUnavailable" || statusKey === "photoTooLarge",
				});
			}
			showStatus("alert", t(statusKey));
			buttonRef.current?.focus();
		},
		[key, showStatus, t],
	);

	const closeCard = useCallback(
		(announce: string, kind: Status["kind"] = "status", ttl = 3000) => {
			tokenRef.current += 1;
			stopTracks();
			setPhase("idle");
			setError(undefined);
			showStatus(kind, announce, ttl);
			buttonRef.current?.focus();
		},
		[stopTracks, showStatus],
	);

	// Leaving the component releases the camera and clears this composer's status and download.
	useEffect(
		() => () => {
			tokenRef.current += 1;
			if (successTimer.current !== undefined) window.clearTimeout(successTimer.current);
			stopTracks();
			writeStatus(key, { status: undefined, download: undefined, downloadUrl: undefined, downloadable: false });
		},
		[key, stopTracks],
	);

	// Tab hidden: while requesting, mark hidden so a late stream is stopped; while previewing, close and discard.
	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				hiddenRef.current = true;
				if (phase === "preview") {
					tokenRef.current += 1;
					stopTracks();
					setPhase("idle");
					setError(undefined);
					showStatus("alert", t("tabHidden"));
					buttonRef.current?.focus();
				}
			} else {
				hiddenRef.current = false;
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

	// Document-level key handling while the card is open (capture phase), so Esc/Tab cannot escape the card
	// after a click on the non-focusable preview. Tab cycles the card's controls, Shift+Tab too.
	useEffect(() => {
		if (phase !== "preview") return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				closeCard(t("cameraClosed"));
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
	}, [phase, t, closeCard]);

	// A camera unplugged while the preview is open: a track ending we did not cause, or the device vanishing.
	useEffect(() => {
		if (phase !== "preview") return;
		const onEnded = () => {
			if (streamRef.current !== undefined && stoppedRef.current.has(streamRef.current)) return;
			tokenRef.current += 1;
			stopTracks();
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

	// A press outside the card closes it, as Cancel does.
	useEffect(() => {
		if (phase !== "preview") return;
		const onPointer = (event: PointerEvent) => {
			const target = event.target as Node;
			if (!cardRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
				closeCard(t("cameraClosed"));
			}
		};
		document.addEventListener("pointerdown", onPointer);
		return () => document.removeEventListener("pointerdown", onPointer);
	}, [phase, t, closeCard]);

	type Request = { readonly stream: MediaStream } | { readonly key: ErrorKey };
	const requestStream = async (deviceId?: string, switching = false): Promise<Request | undefined> => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				video: deviceId === undefined ? { facingMode: "user" } : { deviceId: { exact: deviceId } },
				audio: false,
			});
			return { stream };
		} catch (caught) {
			if (cancelRef.current || hiddenRef.current) return undefined;
			const name = caught instanceof DOMException || caught instanceof Error ? caught.name : "";
			const key =
				switching && (name === "NotFoundError" || name === "OverconstrainedError")
					? "cameraDisconnected"
					: errorKeyOf(caught);
			return { key };
		}
	};

	const open = async () => {
		if (phase === "preview" || phase === "requesting" || capturing) return;
		if (!window.isSecureContext || navigator.mediaDevices?.getUserMedia === undefined) {
			fail(window.isSecureContext ? "unsupported" : "insecure");
			return;
		}
		// A new capture revokes any earlier download.
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false });
		cancelRef.current = false;
		hiddenRef.current = false;
		setPhase("requesting");
		setError(undefined);
		showStatus("status", t("waitingPermission"));
		const result = await requestStream(selected);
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
		showStatus("status", t("previewReady"));
		void listDevices();
	};

	const switchDevice = async (deviceId: string) => {
		const previous = activeRef.current;
		if (deviceId === selected) return;
		stopTracks();
		setSelected(deviceId);
		const result = await requestStream(deviceId === "" ? undefined : deviceId, true);
		if (result !== undefined && "stream" in result) {
			assignStream(result.stream);
			setPhase("preview");
			const label = devices.find((device) => device.deviceId === deviceId)?.label || t("browserDefault");
			showStatus("status", t("deviceChanged", label));
			return;
		}
		// The switch failed: restore the previous device first, keeping the card open on a live stream.
		// Only if no stream can be restored does the card close, with the original failure announced.
		const back = await requestStream(previous === undefined ? undefined : previous);
		if (back !== undefined && "stream" in back) {
			setSelected(previous);
			assignStream(back.stream);
			setPhase("preview");
			if (result !== undefined && "key" in result) showStatus("alert", t(result.key));
			return;
		}
		// Both the new and the previous device failed: forget the dead selection so a reopen
		// starts from the System default instead of re-requesting a dead device.
		setSelected(undefined);
		activeRef.current = undefined;
		if (result !== undefined && "key" in result) fail(result.key);
		if (cancelRef.current || hiddenRef.current) setPhase("idle");
	};

	const attach = (file: File) => {
		if (file.size > MAX_BYTES) return fail("photoTooLarge", file);
		const zone = buttonRef.current?.closest("[data-attach-drop]");
		if (zone === null || zone === undefined) return fail("attachUnavailable", file);
		const data = new DataTransfer();
		data.items.add(file);
		const handled = zone.dispatchEvent(
			new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
		);
		// dispatchEvent returns false when the handler called preventDefault(), i.e. the drop was taken.
		if (handled) return fail("attachUnavailable", file);
		writeStatus(key, { download: undefined, downloadUrl: undefined, downloadable: false });
		setCapturing(false);
		setPhase("idle");
		showStatus("status", t("photoAdded"));
		buttonRef.current?.focus();
	};

	const takePhoto = async () => {
		if (phase !== "preview" || capturing) return;
		const video = videoRef.current;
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
			// Mirrored like the preview, so the saved photo matches what the person saw.
			ctx.translate(width, 0);
			ctx.scale(-1, 1);
		}
		ctx.drawImage(video, 0, 0, width, height);
		stopTracks();
		canvas.toBlob(
			(blob) => {
				if (token !== tokenRef.current) return; // Cancelled, hidden, or unmounted: never attach.
				if (blob === null) return fail("captureFailed");
				attach(new File([blob], fileNameOf(new Date()), { type: "image/jpeg" }));
			},
			"image/jpeg",
			0.9,
		);
	};

	const onButton = () => {
		if (phase === "preview" || capturing) return; // Never a second stream while the card is open.
		if (phase === "requesting") {
			cancelRef.current = true;
			setPhase("idle");
			writeStatus(key, { status: undefined });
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
	const selectedLabel = devices.find((device) => device.deviceId === selected)?.label || t("browserDefault");

	return (
		<span style={{ position: "relative", display: "inline-flex" }}>
			{phase === "preview" && (
				<div
					aria-label={t("camera")}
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
							transform: mirrored ? "scaleX(-1)" : undefined,
						}}
						tabIndex={-1}
					/>
					<Text>{t("previewNotice")}</Text>
					{devices.length > 1 ? (
						<div>
							<label htmlFor={`${key}-camera`}>
								{t("cameraLabel")}
								<select
									id={`${key}-camera`}
									onChange={(event) => void switchDevice(event.target.value)}
									ref={selectRef}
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
						<Text>{`${t("cameraLabel")}: ${selectedLabel}`}</Text>
					)}
					<div style={{ display: "flex", gap: "0.5rem" }}>
						<Button
							aria-busy={capturing}
							disabled={capturing}
							hierarchy="primary"
							onClick={() => void takePhoto()}
							ref={takeRef}
						>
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
				aria-busy={phase === "requesting" || capturing}
				hierarchy="tertiary"
				onClick={onButton}
				ref={buttonRef}
			>
				{phase === "error" ? <ErrorIcon aria-hidden="true" /> : <ImageIcon />}
			</IconButton>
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
