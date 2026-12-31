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
	constructor(_stream: MediaStream, options: MediaRecorderOptions) {
		this.mimeType = options.mimeType ?? "video/webm";
		FakeRecorder.instances.push(this);
	}
	start(_timeslice?: number): void {
		this.state = "recording";
	}
	stop(): void {
		this.stopCalls += 1;
		this.state = "inactive";
		const data = new Blob(["fake video"], { type: this.mimeType });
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
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Camera" });
	await page.screen.findByRole("button", { name: "Take snapshot" });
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
