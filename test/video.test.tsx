import assert from "node:assert/strict";
import { it } from "node:test";
import { waitFor } from "@testing-library/dom";
import {
	FakeRecorder,
	mediaCalls,
	mockNow,
	openLiveModal,
	openModal,
	recordClip,
	sent,
	streams,
	uploads,
} from "./modal-helpers.tsx";

it("merges audio only on Record, reviews, and attaches without sending", async () => {
	const page = await openModal();
	const advance = mockNow();
	await openLiveModal(page);
	assert.equal(mediaCalls[0]?.audio, false);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	assert.equal(FakeRecorder.instances[0]?.stream.getVideoTracks()[0], streams[0]!.getVideoTracks()[0]);
	await page.screen.findByRole("button", { name: "Stop recording" });
	assert.ok(mediaCalls.some((call) => call.video === undefined && call.audio));
	assert.equal(streams[0]!.getVideoTracks()[0]!.readyState, "live");
	advance(3000);
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
	const review = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	assert.equal(review.getAttribute("aria-label"), "Recorded clip preview");
	assert.equal(getComputedStyle(review).transform, "none");
	assert.match(review.getAttribute("poster") ?? "", /^data:image\/jpeg/);
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	assert.match(uploads[0]!.name, /^video-.*\.webm$/);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	assert.deepEqual(sent, []);
});

it("auto-stops at 30 seconds exactly once", async () => {
	const page = await openModal();
	const advance = mockNow();
	let interval: (() => void) | undefined;
	const originalSet = window.setInterval;
	const originalClear = window.clearInterval;
	Object.defineProperty(window, "setInterval", {
		configurable: true,
		value: (handler: () => void) => {
			interval = handler;
			return 1;
		},
	});
	Object.defineProperty(window, "clearInterval", { configurable: true, value: () => {} });
	try {
		await openLiveModal(page);
		await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
		advance(30_000);
		assert.ok(interval);
		interval();
		await page.screen.findByRole("button", { name: "Attach video" });
		assert.equal(FakeRecorder.instances[0]?.stopCalls, 1);
		interval();
		assert.equal(FakeRecorder.instances[0]?.stopCalls, 1);
		assert.equal(
			streams[0]!.getTracks().every((track) => track.readyState === "ended"),
			true,
		);
	} finally {
		Object.defineProperty(window, "setInterval", { configurable: true, value: originalSet });
		Object.defineProperty(window, "clearInterval", { configurable: true, value: originalClear });
	}
});

it("discards a clip shorter than two seconds", async () => {
	const page = await openModal();
	mockNow();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /too short/));
	assert.equal(uploads.length, 0);
	assert.ok(await page.screen.findByRole("button", { name: "Try again" }));
});

it("plays, pauses, and resets the review toggle on ended", async () => {
	const page = await openModal();
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	const video = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	Object.defineProperty(video, "duration", { configurable: true, get: () => Number.POSITIVE_INFINITY });
	Object.defineProperty(video, "readyState", { configurable: true, get: () => 1 });
	video.dispatchEvent(new Event("loadedmetadata"));
	assert.equal(video.currentTime, 0.01);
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
	video.addEventListener("ended", () => {
		playing = false;
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Play preview" }));
	await page.screen.findByRole("button", { name: "Pause preview" });
	video.currentTime = 2;
	video.dispatchEvent(new Event("ended"));
	assert.equal(video.currentTime, 0);
	await page.screen.findByRole("button", { name: "Play preview" });
	assert.equal(playing, false);
	await page.user.click(await page.screen.findByRole("button", { name: "Play preview" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Pause preview" }));
	await page.screen.findByRole("button", { name: "Play preview" });
});

it("surfaces clip playback errors and returns to review on Retry", async () => {
	const page = await openModal();
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	const video = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	video.dispatchEvent(new Event("error"));
	await page.screen.findByRole("button", { name: "Try again" });
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /could not be played/);
	await page.user.click(await page.screen.findByRole("button", { name: "Try again" }));
	await page.screen.findByRole("button", { name: "Attach video" });
	assert.equal((document.querySelector('[role="dialog"] video') as HTMLVideoElement).src, video.src);
});

it("keeps snapshots usable when microphone permission is denied", async () => {
	const page = await openModal({ devices: true });
	await openLiveModal(page);
	const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			if (!constraints.video) throw new DOMException("Mic denied", "NotAllowedError");
			return original(constraints);
		},
	});
	Object.defineProperty(navigator.permissions, "query", {
		configurable: true,
		value: async ({ name }: PermissionDescriptor) => ({ state: name === "microphone" ? "denied" : "granted" }),
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Microphone access is blocked/),
	);
	assert.ok(document.querySelector("[data-preview-error]"));
	assert.equal(document.querySelector("[data-device-controls]"), null);
	assert.equal(page.screen.queryByRole("button", { name: "Dismiss" }), null);
	assert.ok(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Attach photo" });
});

it("returns to live preview after Retake or Discard video and revokes the clip URL", async () => {
	const page = await openModal();
	const advance = mockNow();
	const revoked: string[] = [];
	const created: string[] = [];
	const originalCreate = URL.createObjectURL.bind(URL);
	Object.defineProperty(URL, "createObjectURL", {
		configurable: true,
		value: (blob: Blob) => {
			const url = originalCreate(blob);
			created.push(url);
			return url;
		},
	});
	const originalRevoke = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			originalRevoke(url);
		},
	});
	await openLiveModal(page);
	await recordClip(page, advance);
	const firstUrl = created.at(-1)!;
	const oldReview = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	assert.equal(oldReview.src, firstUrl);
	await page.user.click(await page.screen.findByRole("button", { name: "Retake video" }));
	oldReview.dispatchEvent(new Event("error"));
	await page.screen.findByRole("button", { name: "Start recording" });
	assert.equal(page.screen.queryByRole("button", { name: "Try again" }), null);
	assert.equal(revoked.includes(firstUrl), true);
	await recordClip(page, advance);
	await page.user.click(await page.screen.findByRole("button", { name: "Discard video" }));
	await page.screen.findByRole("button", { name: "Take photo" });
	assert.equal(uploads.length, 0);
	Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: originalRevoke });
	Object.defineProperty(URL, "createObjectURL", { configurable: true, value: originalCreate });
});

it("leaves snapshot capture available when video recording is unsupported", async () => {
	const page = await openModal();
	await openLiveModal(page);
	Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: undefined });
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /isn't supported/));
	assert.ok(document.querySelector("[data-preview-error]"));
	assert.equal(page.screen.queryByRole("button", { name: "Dismiss" }), null);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Attach photo" });
});

it("offers Download when video attachment is unavailable", async () => {
	const page = await openModal({ attach: false });
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /can't attach files/));
	assert.ok(await page.screen.findByRole("dialog", { name: "Camera" }));
	assert.ok(await page.screen.findByRole("link", { name: "Download" }));
});

it("offers Download for a clip over the size ceiling", async () => {
	const page = await openModal();
	const advance = mockNow();
	const size = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!;
	Object.defineProperty(Blob.prototype, "size", {
		configurable: true,
		get(this: Blob) {
			return this.type.startsWith("video/") ? 26_000_000 : size.get!.call(this);
		},
	});
	try {
		await openLiveModal(page);
		await recordClip(page, advance);
		await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
		await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /too large/));
		assert.ok(await page.screen.findByRole("link", { name: "Download" }));
	} finally {
		Object.defineProperty(Blob.prototype, "size", size);
	}
});

it("discards recording on tab hide and cleans up on unmount", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
	await openLiveModal(page);
	const advance = mockNow();
	await recordClip(page, advance);
	page.render(null);
	await waitFor(() =>
		assert.equal(
			streams
				.at(-1)!
				.getTracks()
				.every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(uploads.length, 0);
});

it("attaches video in a start-screen composer", async () => {
	const page = await openModal({ session: false });
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	await waitFor(() => assert.match(document.body.textContent ?? "", /video-\d{4}-\d{2}-\d{2}-\d{6}\.webm/));
	assert.deepEqual(sent, []);
});

it("hides device selectors during recording and finishing", async () => {
	const page = await openModal({ devices: true });
	await openLiveModal(page);
	await page.screen.findByLabelText("Camera", { selector: "select" });
	await page.screen.findByLabelText("Microphone", { selector: "select" });
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	assert.equal(page.screen.queryByLabelText("Camera", { selector: "select" }), null);
	assert.equal(page.screen.queryByLabelText("Microphone", { selector: "select" }), null);
	const recorder = FakeRecorder.instances[0]!;
	recorder.stop = function () {
		this.stopCalls += 1;
		this.state = "inactive";
	};
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	assert.equal(page.screen.queryByLabelText("Camera", { selector: "select" }), null);
	assert.equal(page.screen.queryByLabelText("Microphone", { selector: "select" }), null);
	page.render(null);
});

it("uses microphone-specific copy when a microphone switch fails", async () => {
	const page = await openModal({ devices: true });
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			const id =
				((constraints.audio as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact ??
				"default";
			if (id === "mic-2") throw new DOMException("No microphone", "NotFoundError");
			const canvas = document.createElement("canvas");
			canvas.width = 320;
			canvas.height = 240;
			return canvas.captureStream(30);
		},
	});
	await openLiveModal(page);
	const select = (await page.screen.findByLabelText("Microphone", { selector: "select" })) as HTMLSelectElement;
	select.value = "mic-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /microphone was disconnected/),
	);
	assert.ok(await page.screen.findByRole("dialog", { name: "Camera" }));
});

it("reports recorder construction and empty-clip failures", async () => {
	const page = await openModal();
	class BrokenRecorder {
		static isTypeSupported() {
			return true;
		}
		constructor() {
			throw new Error("recorder unavailable");
		}
	}
	Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: BrokenRecorder });
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Couldn't record the video/),
	);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
});

it("uses combined permission copy when camera and microphone are denied", async () => {
	const page = await openModal();
	await openLiveModal(page);
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			throw new DOMException("Denied", "NotAllowedError");
		},
	});
	Object.defineProperty(navigator.permissions, "query", {
		configurable: true,
		value: async () => ({ state: "denied" }),
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await waitFor(() =>
		assert.match(
			document.querySelector('[role="alert"]')?.textContent ?? "",
			/Camera or microphone access is blocked/,
		),
	);
});
