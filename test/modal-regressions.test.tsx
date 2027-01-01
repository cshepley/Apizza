import assert from "node:assert/strict";
import { it } from "node:test";
import { waitFor } from "@testing-library/dom";
import {
	fakeStream,
	mediaCalls,
	mockNow,
	openLiveModal,
	openModal,
	recordClip,
	streams,
	uploads,
} from "./modal-helpers.tsx";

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
	const cancel = await page.screen.findByRole("button", { name: "Close camera" });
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
	await page.user.click(await page.screen.findByRole("button", { name: "Close camera" }));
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
	await page.screen.findByRole("button", { name: "Close camera" });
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
	assert.equal(
		getComputedStyle(document.querySelector("[data-apizza-status] output") as HTMLElement).position,
		"absolute",
	);
	const snapshot = await page.screen.findByRole("button", { name: "Take photo" });
	assert.ok(snapshot.querySelector("svg"));
	await page.user.click(snapshot);
	const attach = await page.screen.findByRole("button", { name: "Attach photo" });
	await waitFor(() => assert.equal(document.activeElement, attach));
	assert.equal(document.querySelector('[role="dialog"] img')?.getAttribute("alt"), "Captured photo");
	assert.equal(
		getComputedStyle(document.querySelector("[data-apizza-status] output") as HTMLElement).position,
		"absolute",
	);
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
	assert.match(document.querySelector("[data-apizza-status] output")?.textContent ?? "", /Recording video with audio/);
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

it("focuses errors and keeps Download keyboard accessible without footer status controls", async () => {
	const page = await openModal({ attach: false });
	const advance = mockNow();
	await openLiveModal(page);
	await recordClip(page, advance);
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	const retry = await page.screen.findByRole("button", { name: "Try again" });
	await waitFor(() => assert.equal(document.activeElement, retry));
	const download = await page.screen.findByRole("link", { name: "Download" });
	assert.equal(page.screen.queryByRole("button", { name: "Dismiss" }), null);
	for (let i = 0; i < 10 && document.activeElement !== download; i += 1) {
		await page.user.keyboard("{Tab}");
	}
	assert.equal(document.activeElement, download);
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
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Couldn't capture the photo/);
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
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /can't attach files/);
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

it("keeps three footer controls within 320px and 384px modal widths", async () => {
	const page = await openModal({ devices: true });
	await openLiveModal(page);
	for (const width of [320, 384]) {
		await page.setViewport({ width, height: 800, phone: false });
		await page.screen.findByRole("dialog");
		const dialog = document.querySelector("[data-capture-modal] > div") as HTMLElement;
		assert.ok(dialog);
		const footer = dialog.querySelector("[data-capture-footer]") as HTMLElement;
		assert.ok(footer);
		assert.equal(footer.querySelectorAll("button").length, 3);
		assert.equal(dialog.scrollWidth <= dialog.clientWidth, true, `dialog overflow at ${width}px`);
		assert.equal(footer.scrollWidth <= footer.clientWidth, true, `footer overflow at ${width}px`);
		for (const controls of dialog.querySelectorAll("[data-device-controls]")) {
			assert.equal(controls.scrollWidth <= controls.clientWidth, true, `device controls overflow at ${width}px`);
		}
		const outsideButtons = Array.from(dialog.querySelectorAll("button")).filter(
			(button) => !footer.contains(button) && button.getAttribute("aria-label") !== "Close camera",
		);
		assert.equal(outsideButtons.length, 0, `unexpected buttons outside footer at ${width}px`);
		assert.equal(dialog.querySelector("[data-apizza-status] button"), null);
		assert.equal(dialog.querySelector("[data-apizza-status] a"), null);
		const dialogBox = dialog.getBoundingClientRect();
		for (const button of footer.querySelectorAll("button")) {
			const box = button.getBoundingClientRect();
			assert.equal(
				box.left >= dialogBox.left && box.right <= dialogBox.right,
				true,
				`button overflow at ${width}px`,
			);
		}
	}
});

it("discards a recording from trash and returns to live preview", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await page.screen.findByRole("button", { name: "Stop recording" });
	await page.user.click(await page.screen.findByRole("button", { name: "Discard video" }));
	await page.screen.findByRole("button", { name: "Start recording" });
	assert.ok(page.screen.queryByRole("dialog"));
	assert.equal(uploads.length, 0);
	assert.equal(
		streams.some((stream) => stream.getTracks().some((track) => track.readyState === "live")),
		true,
	);
});
