// Video composer tests use a real Pi Roam page and attachment path with a fake MediaRecorder and camera stream.
import assert from "node:assert/strict";
import { it } from "node:test";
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
import { waitFor } from "@testing-library/dom";
import { useEffect, useRef } from "react";

const uploads: File[] = [];
const sent: unknown[] = [];
const streams: MediaStream[] = [];
const mediaCalls: MediaStreamConstraints[] = [];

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

const attacherFacet = defineFacet((_host, self) => {
	composerPart(self, { slot: "attach", part: "test.attach", component: TestAttacher });
});

function Harness({ session }: { readonly session: boolean }) {
	const handleRef = useRef<ComposerHandle | null>(null);
	return (
		<AttachDrop to={handleRef}>
			<Composer
				draft="test/video"
				placeholder="Message"
				ref={handleRef}
				send={async (parts) => {
					sent.push(parts);
				}}
				slots={["controls", "below", "attach"]}
				where={
					session
						? {
								workspace: ids.session("video-session"),
								session: ids.session("video-session"),
								conversation: "main" as never,
							}
						: { workspace: ids.session("video-session") }
				}
			/>
		</AttachDrop>
	);
}

function BareHarness() {
	return (
		<Composer
			draft="test/video"
			placeholder="Message"
			send={async (parts) => {
				sent.push(parts);
			}}
			slots={["controls", "below", "attach"]}
			where={{
				workspace: ids.session("video-session"),
				session: ids.session("video-session"),
				conversation: "main" as never,
			}}
		/>
	);
}

function fakeStream(): MediaStream {
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 240;
	canvas.getContext("2d")?.fillRect(0, 0, 320, 240);
	const stream = canvas.captureStream(30);
	streams.push(stream);
	return stream;
}

class FakeRecorder {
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

async function openVideo(attach = true, session = true) {
	uploads.length = 0;
	sent.length = 0;
	streams.length = 0;
	mediaCalls.length = 0;
	FakeRecorder.instances.length = 0;
	Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeRecorder });
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			mediaCalls.push(constraints);
			return fakeStream();
		},
	});
	const page = await componentPage({ as: "participant", facets: [{ name: "test.attach", facet: attacherFacet }] });
	page.render(attach ? <Harness session={session} /> : <BareHarness />);
	return page;
}

async function openPreview(page: Awaited<ReturnType<typeof openVideo>>) {
	await page.user.click(await page.screen.findByRole("button", { name: "Record a short video (up to 30 seconds)" }));
	await page.screen.findByRole("dialog", { name: "Record a short video" });
}

it("records, reviews, and attaches a video without sending", async () => {
	const page = await openVideo();
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.screen.findByRole("button", { name: "Stop recording" });
	now += 3000;
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
	const attach = await page.screen.findByRole("button", { name: "Attach video" });
	assert.equal(document.activeElement, attach, "review focuses Attach video");
	await page.user.click(attach);
	await waitFor(() => assert.equal(uploads.length, 1));
	assert.match(uploads[0]!.name, /^video-\d{4}-\d{2}-\d{2}-\d{6}\.webm$/);
	assert.equal(uploads[0]!.type, "video/webm;codecs=vp9,opus");
	assert.deepEqual(sent, [], "nothing was sent");
});

it("discards a clip shorter than two seconds", async () => {
	const page = await openVideo();
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /too short/));
	assert.equal(uploads.length, 0);
	assert.equal(page.screen.queryByRole("dialog"), null);
	now += 2000;
});

it("retakes into a fresh preview and discards the old clip", async () => {
	const page = await openVideo();
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	now += 3000;
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Retake" });
	await page.user.click(await page.screen.findByRole("button", { name: "Retake" }));
	await page.screen.findByRole("button", { name: "Start recording" });
	assert.equal(uploads.length, 0);
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel" }));
	assert.equal(page.screen.queryByRole("dialog"), null);
});

it("auto-stops at 30 seconds exactly once", async () => {
	const page = await openVideo();
	let now = 1000;
	let interval: (() => void) | undefined;
	const originalNow = performance.now;
	const originalSetInterval = window.setInterval;
	const originalClearInterval = window.clearInterval;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	Object.defineProperty(window, "setInterval", {
		configurable: true,
		value: (handler: () => void) => {
			interval = handler;
			return 1;
		},
	});
	Object.defineProperty(window, "clearInterval", { configurable: true, value: () => {} });
	try {
		await openPreview(page);
		await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
		now += 30_000;
		assert.ok(interval);
		interval();
		await page.screen.findByRole("button", { name: "Attach video" });
		assert.equal(FakeRecorder.instances[0]?.stopCalls, 1);
		interval();
		assert.equal(FakeRecorder.instances[0]?.stopCalls, 1, "the cap fires only once");
		assert.equal(
			streams[0]!.getTracks().every((track) => track.readyState === "ended"),
			true,
		);
	} finally {
		Object.defineProperty(performance, "now", { configurable: true, value: originalNow });
		Object.defineProperty(window, "setInterval", { configurable: true, value: originalSetInterval });
		Object.defineProperty(window, "clearInterval", { configurable: true, value: originalClearInterval });
	}
});

it("plays and pauses the review clip only on request", async () => {
	const page = await openVideo();
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	now += 3000;
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Play preview" });
	const video = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	let playing = false;
	Object.defineProperty(video, "paused", { configurable: true, get: () => !playing });
	Object.defineProperty(video, "play", {
		configurable: true,
		value: async () => {
			playing = true;
		},
	});
	Object.defineProperty(video, "pause", {
		configurable: true,
		value: () => {
			playing = false;
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Play preview" }));
	await page.screen.findByRole("button", { name: "Pause preview" });
	assert.equal(playing, true);
	await page.user.click(await page.screen.findByRole("button", { name: "Pause preview" }));
	await page.screen.findByRole("button", { name: "Play preview" });
	assert.equal(playing, false);
});

it("reports unsupported video without opening a permission prompt", async () => {
	const page = await openVideo();
	Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: undefined });
	await page.user.click(await page.screen.findByRole("button", { name: "Record a short video (up to 30 seconds)" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /isn't supported/));
	assert.equal(page.screen.queryByRole("dialog"), null);
	assert.ok(await page.screen.findByRole("button", { name: "Take a photo" }));
});

it("offers Download when video attachment is unavailable", async () => {
	const page = await openVideo(false);
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	now += 3000;
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /can't attach files/));
	assert.ok(await page.screen.findByRole("link", { name: "Download" }));
	assert.equal(uploads.length, 0);
	assert.deepEqual(sent, []);
});

it("keeps photo and video previews mutually exclusive", async () => {
	const page = await openVideo();
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Record a short video (up to 30 seconds)" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="status"]')?.textContent ?? "", /Close the camera preview/),
	);
	assert.ok(await page.screen.findByRole("dialog", { name: "Take a photo" }));
	await page.user.keyboard("{Escape}");
	await page.user.click(await page.screen.findByRole("button", { name: "Record a short video (up to 30 seconds)" }));
	await page.screen.findByRole("dialog", { name: "Record a short video" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="status"]')?.textContent ?? "", /Close the video preview/),
	);
	assert.ok(await page.screen.findByRole("dialog", { name: "Record a short video" }));
});

it("stops recording and tracks on unmount", async () => {
	const page = await openVideo();
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	page.render(null);
	await waitFor(() =>
		assert.equal(
			streams[0]!.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(FakeRecorder.instances[0]?.state, "inactive");
	assert.equal(uploads.length, 0);
});

it("revokes the review URL on unmount", async () => {
	const page = await openVideo();
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	const revoked: string[] = [];
	const originalRevoke = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			originalRevoke(url);
		},
	});
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	now += 3000;
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
	const url = (document.querySelector('[role="dialog"] video') as HTMLVideoElement).src;
	page.render(null);
	await waitFor(() => assert.equal(revoked.includes(url), true));
	Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: originalRevoke });
});

it("offers Download for a clip over the size ceiling", async () => {
	const page = await openVideo();
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	const size = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!;
	Object.defineProperty(Blob.prototype, "size", {
		configurable: true,
		get(this: Blob) {
			return this.type.startsWith("video/") ? 26_000_000 : size.get!.call(this);
		},
	});
	try {
		await openPreview(page);
		await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
		now += 3000;
		await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
		await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /too large/));
		assert.ok(await page.screen.findByRole("link", { name: "Download" }));
		assert.equal(uploads.length, 0);
	} finally {
		Object.defineProperty(Blob.prototype, "size", size);
	}
});

it("discards recording when the tab is hidden", async () => {
	const page = await openVideo();
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /tab was hidden/));
	assert.equal(page.screen.queryByRole("dialog"), null);
	assert.equal(uploads.length, 0);
	assert.equal(FakeRecorder.instances[0]?.state, "inactive");
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
});

it("discards and stops when the camera ends during recording", async () => {
	const page = await openVideo();
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	for (const track of streams[0]!.getTracks()) track.dispatchEvent(new Event("ended"));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/),
	);
	assert.equal(page.screen.queryByRole("dialog"), null);
	assert.equal(uploads.length, 0);
	assert.equal(FakeRecorder.instances[0]?.state, "inactive");
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
});

it("attaches video in a start-screen composer", async () => {
	const page = await openVideo(true, false);
	let now = 1000;
	Object.defineProperty(performance, "now", { configurable: true, value: () => now });
	await openPreview(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	now += 3000;
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	await waitFor(() => assert.match(document.body.textContent ?? "", /video-\d{4}-\d{2}-\d{2}-\d{6}\.webm/));
	assert.deepEqual(sent, []);
});

it("requests video and audio for video but only video for photos", async () => {
	const page = await openVideo();
	await openPreview(page);
	assert.equal(mediaCalls.length, 1);
	assert.deepEqual(mediaCalls[0]?.audio, { echoCancellation: true, noiseSuppression: true });
	assert.ok(mediaCalls[0]?.video);
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	assert.equal(mediaCalls.at(-1)?.audio, false);
});

it("uses the first supported codec", async () => {
	const page = await openVideo();
	const original = FakeRecorder.isTypeSupported;
	FakeRecorder.isTypeSupported = (type) => type === "video/webm;codecs=vp8,opus";
	try {
		await openPreview(page);
		await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
		assert.equal(FakeRecorder.instances[0]?.mimeType, "video/webm;codecs=vp8,opus");
	} finally {
		FakeRecorder.isTypeSupported = original;
	}
});
