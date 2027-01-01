import { defineFacet } from "@earendil-works/pi-roam/v1";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import {
	AttachDrop,
	type AttacherProps,
	Composer,
	type ComposerHandle,
	composerPart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";

export const uploads: File[] = [];
export const sent: unknown[] = [];
export const streams: MediaStream[] = [];
export const mediaCalls: MediaStreamConstraints[] = [];

function TestAttacher({ report }: AttacherProps) {
	useEffect(() => {
		report({
			kind: "attach",
			attach: {
				upload: async (file, progress) => {
					uploads.push(file);
					progress(file.size);
					return {
						kind: "landed",
						mention: {
							kind: "mention",
							label: file.name,
							type: "pi.files.file" as MentionTypeName,
							subject: { machine: "test", path: `/uploads/test/${file.name}` },
						},
					};
				},
			},
		});
	}, [report]);
	return null;
}

export const attacherFacet = defineFacet((_host, self) => {
	composerPart(self, { slot: "attach", part: "test.attach", component: TestAttacher });
});

function ComposerView({
	session,
	attachRef,
}: {
	readonly session: boolean;
	readonly attachRef: React.Ref<ComposerHandle>;
}) {
	return (
		<Composer
			draft="test/modal"
			placeholder="Message"
			ref={attachRef}
			send={async (parts) => {
				sent.push(parts);
			}}
			slots={["controls", "below", "attach"]}
			where={
				session
					? {
							workspace: ids.session("modal-session"),
							session: ids.session("modal-session"),
							conversation: "main" as never,
						}
					: { workspace: ids.session("modal-session") }
			}
		/>
	);
}

export function Harness({ session = true }: { readonly session?: boolean }) {
	const handleRef = useRef<ComposerHandle | null>(null);
	return (
		<AttachDrop to={handleRef}>
			<ComposerView session={session} attachRef={handleRef} />
		</AttachDrop>
	);
}

export function BareHarness() {
	const handleRef = useRef<ComposerHandle | null>(null);
	return <ComposerView session={true} attachRef={handleRef} />;
}

export function fakeAudioStream(): MediaStream {
	const context = new AudioContext();
	return context.createMediaStreamDestination().stream;
}

export function fakeStream(withAudio = false): MediaStream {
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 240;
	canvas.getContext("2d")?.fillRect(0, 0, 320, 240);
	const stream = canvas.captureStream(30);
	if (withAudio) {
		for (const track of fakeAudioStream().getAudioTracks()) stream.addTrack(track);
	}
	streams.push(stream);
	return stream;
}

const VALID_WEBM_BASE64 =
	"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";

function validVideoBlob(type: string): Blob {
	const bytes = Uint8Array.from(atob(VALID_WEBM_BASE64), (character) => character.charCodeAt(0));
	return new Blob([bytes], { type });
}

export class FakeRecorder {
	static instances: FakeRecorder[] = [];
	static isTypeSupported(type: string): boolean {
		return type.includes("webm");
	}
	state: RecordingState = "inactive";
	stopCalls = 0;
	ondataavailable: ((event: BlobEvent) => void) | null = null;
	onstop: (() => void) | null = null;
	onerror: (() => void) | null = null;
	readonly mimeType: string;
	readonly stream: MediaStream;
	constructor(stream: MediaStream, options: MediaRecorderOptions) {
		this.stream = stream;
		this.mimeType = options.mimeType ?? "video/webm";
		FakeRecorder.instances.push(this);
	}
	start(_timeslice?: number): void {
		this.state = "recording";
	}
	stop(): void {
		this.stopCalls += 1;
		this.state = "inactive";
		const data = validVideoBlob(this.mimeType);
		this.ondataavailable?.({ data } as BlobEvent);
		queueMicrotask(() => this.onstop?.());
	}
}

export function mockNow(start = 1000): (milliseconds: number) => void {
	let value = start;
	Object.defineProperty(performance, "now", { configurable: true, value: () => value });
	return (milliseconds) => {
		value += milliseconds;
	};
}

export async function openModal({ attach = true, session = true, devices = false } = {}) {
	uploads.length = 0;
	sent.length = 0;
	streams.length = 0;
	mediaCalls.length = 0;
	FakeRecorder.instances.length = 0;
	Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeRecorder });
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () =>
			devices
				? [
						{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" },
						{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" },
						{ kind: "audioinput", deviceId: "mic-1", label: "Mic one", groupId: "" },
						{ kind: "audioinput", deviceId: "mic-2", label: "Mic two", groupId: "" },
					]
				: [],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			mediaCalls.push(constraints);
			if (constraints.video === false || (constraints.audio && !constraints.video)) return fakeAudioStream();
			return fakeStream(constraints.audio !== false);
		},
	});
	const page = await componentPage({ as: "participant", facets: [{ name: "test.attach", facet: attacherFacet }] });
	page.render(attach ? <Harness session={session} /> : <BareHarness />);
	return page;
}

export async function openLiveModal(page: Awaited<ReturnType<typeof openModal>>) {
	await page.user.click(await page.screen.findByRole("button", { name: "Open camera" }));
	await page.screen.findByRole("dialog", { name: "Camera" });
	await page.screen.findByRole("button", { name: "Take photo" });
}

export async function recordClip(
	page: Awaited<ReturnType<typeof openModal>>,
	advance: (ms: number) => void,
	ms = 3000,
) {
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.screen.findByRole("button", { name: "Stop recording" });
	advance(ms);
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
}
