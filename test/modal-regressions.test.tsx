import assert from "node:assert/strict";
import { it } from "node:test";
import { waitFor } from "@testing-library/dom";
import { fakeStream, mediaCalls, mockNow, openLiveModal, openModal, recordClip, streams } from "./modal-helpers.tsx";

it("cancels a pending permission request with Escape and stops a late stream", async () => {
	const page = await openModal();
	let resolveRequest: ((stream: MediaStream) => void) | undefined;
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: () =>
			new Promise<MediaStream>((resolve) => {
				resolveRequest = resolve;
			}),
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Open camera" }));
	const cancel = await page.screen.findByRole("button", { name: "Cancel camera request" });
	assert.equal(document.querySelector('[role="dialog"] video'), null);
	assert.equal(document.activeElement, cancel);
	assert.doesNotMatch(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera is on while/);
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	await waitFor(() => assert.equal(document.activeElement?.getAttribute("aria-label"), "Open camera"));
	const late = fakeStream();
	resolveRequest?.(late);
	await waitFor(() =>
		assert.equal(
			late.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(page.screen.queryByRole("dialog"), null);
});

it("cancels a pending request with its modal button", async () => {
	const page = await openModal();
	let resolveRequest: ((stream: MediaStream) => void) | undefined;
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: () =>
			new Promise<MediaStream>((resolve) => {
				resolveRequest = resolve;
			}),
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Open camera" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel camera request" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	const late = fakeStream();
	resolveRequest?.(late);
	await waitFor(() =>
		assert.equal(
			late.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(page.screen.queryByRole("dialog"), null);
});

it("closes a pending request when the tab is hidden", async () => {
	const page = await openModal();
	let resolveRequest: ((stream: MediaStream) => void) | undefined;
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: () =>
			new Promise<MediaStream>((resolve) => {
				resolveRequest = resolve;
			}),
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Open camera" }));
	await page.screen.findByRole("button", { name: "Cancel camera request" });
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	const late = fakeStream();
	resolveRequest?.(late);
	await waitFor(() =>
		assert.equal(
			late.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /tab was hidden/);
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

it("uses camera-icon photo controls, notices, announcements, and focus", async () => {
	const page = await openModal();
	await openLiveModal(page);
	assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera is on while this window/);
	const snapshot = await page.screen.findByRole("button", { name: "Take photo" });
	assert.ok(snapshot.querySelector("svg"));
	await page.user.click(snapshot);
	const attach = await page.screen.findByRole("button", { name: "Attach photo" });
	await waitFor(() => assert.equal(document.activeElement, attach));
	assert.equal(document.querySelector('[role="dialog"] img')?.getAttribute("alt"), "Captured photo");
	assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera is on while this window/);
	assert.match(document.querySelector("[data-apizza-status] output")?.textContent ?? "", /Photo captured/);
	const retake = await page.screen.findByRole("button", { name: "Retake photo" });
	assert.ok(retake.querySelector("svg"));
	await page.user.click(retake);
	await waitFor(() => assert.equal(document.activeElement, retake));
	assert.match(document.querySelector("[data-apizza-status] output")?.textContent ?? "", /Photo retaken/);
	await page.user.click(await page.screen.findByRole("button", { name: "Discard photo" }));
	const liveSnapshot = await page.screen.findByRole("button", { name: "Take photo" });
	await waitFor(() => assert.equal(document.activeElement, liveSnapshot));
	assert.match(document.querySelector("[data-apizza-status] output")?.textContent ?? "", /Photo discarded/);
});

it("shows microphone privacy only while audio is live and differentiates video Retake and Discard", async () => {
	const page = await openModal({ devices: true });
	const advance = mockNow();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.screen.findByRole("button", { name: "Stop recording" });
	assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera and microphone are on/);
	advance(3000);
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
	assert.doesNotMatch(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera and microphone are on/);
	await page.user.click(await page.screen.findByRole("button", { name: "Retake video" }));
	const record = await page.screen.findByRole("button", { name: "Start recording" });
	await waitFor(() => assert.equal(document.activeElement, record));
	assert.match(document.querySelector("[data-apizza-status] output")?.textContent ?? "", /Ready to record/);
	await recordClip(page, advance);
	await page.user.click(await page.screen.findByRole("button", { name: "Discard video" }));
	const snapshot = await page.screen.findByRole("button", { name: "Take photo" });
	await waitFor(() => assert.equal(document.activeElement, snapshot));
	assert.match(
		document.querySelector("[data-apizza-status] output")?.textContent ?? "",
		/Camera is back in live preview/,
	);
});

it("switches camera in preview without requesting microphone audio", async () => {
	const page = await openModal({ devices: true });
	await openLiveModal(page);
	mediaCalls.length = 0;
	const select = (await page.screen.findByLabelText("Camera", { selector: "select" })) as HTMLSelectElement;
	select.value = "cam-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await page.screen.findByRole("button", { name: "Take photo" });
	await waitFor(() => assert.equal(select.value, "cam-2"));
	assert.equal(mediaCalls.length, 1);
	assert.equal(mediaCalls[0]?.audio, false);
});

it("does not request audio again after an explicit microphone switch", async () => {
	const page = await openModal({ devices: true });
	const advance = mockNow();
	await openLiveModal(page);
	const select = (await page.screen.findByLabelText("Microphone", { selector: "select" })) as HTMLSelectElement;
	select.value = "mic-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await page.screen.findByRole("button", { name: "Start recording" });
	assert.equal(streams.at(-1)?.getAudioTracks().length, 1);
	mediaCalls.length = 0;
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.screen.findByRole("button", { name: "Stop recording" });
	assert.equal(mediaCalls.length, 0);
	advance(3000);
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
});

it("focuses errors and includes Download and Dismiss in the modal Tab trap", async () => {
	const page = await openModal({ attach: false });
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	const retry = await page.screen.findByRole("button", { name: "Try again" });
	await waitFor(() => assert.equal(document.activeElement, retry));
	const download = await page.screen.findByRole("link", { name: "Download" });
	await page.user.keyboard("{Tab}");
	assert.equal(document.activeElement?.textContent, "Close");
	await page.user.keyboard("{Tab}");
	assert.equal(document.activeElement?.textContent, "Dismiss");
	await page.user.keyboard("{Tab}");
	assert.equal(document.activeElement, download);
	await page.user.keyboard("{Shift>}{Tab}{/Shift}");
	assert.equal(document.activeElement?.textContent, "Dismiss");
	await page.user.keyboard("{Enter}");
	await waitFor(() => assert.equal(page.screen.queryByRole("alert"), null));
	assert.equal(page.screen.queryByRole("link", { name: "Download" }), null);
});

it("cancels a delayed video retake without reopening or leaking tracks", async () => {
	const page = await openModal();
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	let resolveRequest: ((stream: MediaStream) => void) | undefined;
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: () =>
			new Promise<MediaStream>((resolve) => {
				resolveRequest = resolve;
			}),
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Retake video" }));
	await page.screen.findByText("Opening camera…");
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	const late = fakeStream();
	resolveRequest?.(late);
	await waitFor(() =>
		assert.equal(
			late.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(page.screen.queryByRole("dialog"), null);
});

it("shows a live-stream error notice and Retry ends the old stream", async () => {
	const page = await openModal();
	await openLiveModal(page);
	const preview = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	Object.defineProperty(preview, "videoWidth", { configurable: true, get: () => 0 });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	const retry = await page.screen.findByRole("button", { name: "Try again" });
	assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera is on while this window/);
	const oldStream = streams[0]!;
	await page.user.click(retry);
	await page.screen.findByRole("button", { name: "Take photo" });
	await waitFor(() =>
		assert.equal(
			oldStream.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(streams.filter((stream) => stream.getTracks().some((track) => track.readyState === "live")).length, 1);
});

it("closes a live-stream photo attachment error on tab hide", async () => {
	const page = await openModal({ attach: false });
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
	await page.screen.findByRole("button", { name: "Try again" });
	assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera is on while this window/);
	const stream = streams[0]!;
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.equal(
		stream.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /tab was hidden/);
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

it("omits the privacy notice for a stopped-stream recorder error", async () => {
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
	await page.screen.findByRole("button", { name: "Try again" });
	assert.doesNotMatch(document.querySelector('[role="dialog"]')?.textContent ?? "", /Camera is on while/);
});

it("handles camera disconnect during photo review", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Attach photo" });
	const stream = streams[0]!;
	stream.getVideoTracks()[0]!.dispatchEvent(new Event("ended"));
	await page.screen.findByRole("button", { name: "Try again" });
	assert.equal(
		stream.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/);
});
