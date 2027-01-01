import assert from "node:assert/strict";
import { it } from "node:test";
import { waitFor } from "@testing-library/dom";
import { mediaCalls, openLiveModal, openModal, sent, streams, uploads } from "./modal-helpers.tsx";

it("opens one shared modal with video-only capture and one live region", async () => {
	const page = await openModal();
	await openLiveModal(page);
	assert.equal(mediaCalls[0]?.audio, false);
	assert.equal(document.querySelectorAll("[data-apizza-status] output").length, 1);
	assert.equal(document.getElementById("root")?.inert, true);
	assert.equal(document.activeElement?.getAttribute("aria-label"), "Take photo");
});

it("attaches a snapshot through the standard path and stops tracks", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Attach photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	assert.equal(uploads[0]!.type, "image/jpeg");
	assert.match(uploads[0]!.name, /^photo-.*\.jpg$/);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	assert.deepEqual(sent, []);
	assert.equal(page.screen.queryByRole("dialog"), null);
});

it("keeps the saved photo in raw camera orientation while the live preview stays mirrored", async () => {
	const page = await openModal();
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 240;
	const context = canvas.getContext("2d");
	assert.ok(context);
	context.fillStyle = "red";
	context.fillRect(0, 0, 160, 240);
	context.fillStyle = "blue";
	context.fillRect(160, 0, 160, 240);
	const stream = canvas.captureStream(30);
	streams.push(stream);
	(stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void }).requestFrame?.();
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => stream,
	});
	await openLiveModal(page);
	const preview = document.querySelector('[role="dialog"] video') as HTMLVideoElement;
	assert.equal(getComputedStyle(preview).transform, "matrix(-1, 0, 0, 1, 0, 0)");
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Attach photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	const bitmap = await createImageBitmap(uploads[0]!);
	const output = document.createElement("canvas");
	output.width = bitmap.width;
	output.height = bitmap.height;
	const outputContext = output.getContext("2d");
	assert.ok(outputContext);
	outputContext.drawImage(bitmap, 0, 0);
	const left = outputContext.getImageData(80, 120, 1, 1).data;
	const right = outputContext.getImageData(240, 120, 1, 1).data;
	assert.ok(left[0] > 180 && left[2] < 80, `left side should remain red: ${left}`);
	assert.ok(right[2] > 180 && right[0] < 80, `right side should remain blue: ${right}`);
	bitmap.close();
});

it("retakes a snapshot from the same live stream and revokes the old URL", async () => {
	const page = await openModal();
	const revoked: string[] = [];
	const originalRevoke = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			originalRevoke(url);
		},
	});
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Retake photo" });
	const firstUrl = (document.querySelector('[role="dialog"] img') as HTMLImageElement).src;
	await page.user.click(await page.screen.findByRole("button", { name: "Retake photo" }));
	await waitFor(() =>
		assert.notEqual((document.querySelector('[role="dialog"] img') as HTMLImageElement).src, firstUrl),
	);
	assert.equal(revoked.includes(firstUrl), true);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "live"),
		true,
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Discard photo" }));
	await page.screen.findByRole("button", { name: "Take photo" });
	assert.equal(uploads.length, 0);
	Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: originalRevoke });
});

it("returns to live preview after Discard photo", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Discard photo" }));
	await page.screen.findByRole("button", { name: "Take photo" });
	assert.ok(await page.screen.findByRole("dialog", { name: "Camera" }));
	assert.equal(uploads.length, 0);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "live"),
		true,
	);
});

it("shows a non-interactive live PiP during photo review", async () => {
	const page = await openModal();
	await openLiveModal(page);
	const stream = streams[0]!;
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("button", { name: "Attach photo" });
	const pip = document.querySelector("[data-live-pip]") as HTMLVideoElement;
	assert.ok(pip);
	assert.equal(pip.getAttribute("aria-hidden"), "true");
	assert.equal(pip.tabIndex, -1);
	assert.equal(pip.srcObject, stream);
	assert.notEqual(getComputedStyle(pip).display, "none");
	assert.equal(streams.length, 1);
	for (const width of [320, 384]) {
		await page.setViewport({ width, height: 800, phone: false });
		const panel = document.querySelector("[data-capture-modal] > div") as HTMLElement;
		const pipBox = pip.getBoundingClientRect();
		const panelBox = panel.getBoundingClientRect();
		assert.ok(pipBox.left >= panelBox.left && pipBox.right <= panelBox.right);
		assert.ok(pipBox.top >= panelBox.top && pipBox.bottom <= panelBox.bottom);
		assert.equal(panel.scrollWidth <= panel.clientWidth, true);
	}
	await page.user.click(await page.screen.findByRole("button", { name: "Discard photo" }));
	assert.equal(
		stream.getTracks().every((track) => track.readyState === "live"),
		true,
	);
});

it("closes on Escape and stops tracks without attaching", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	assert.equal(uploads.length, 0);
	assert.equal(document.querySelectorAll("[data-apizza-status] output").length, 1);
});

it("keeps permission errors actionable in the modal", async () => {
	const page = await openModal();
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			throw new DOMException("Denied", "NotAllowedError");
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Open camera" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Camera access is blocked/),
	);
	assert.ok(await page.screen.findByRole("dialog", { name: "Camera" }));
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			const canvas = document.createElement("canvas");
			canvas.width = 320;
			canvas.height = 240;
			return canvas.captureStream(30);
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Try again" }));
	await page.screen.findByRole("button", { name: "Take photo" });
});

it("keeps the modal open with Download when attachment is unavailable", async () => {
	const page = await openModal({ attach: false });
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
	await waitFor(() => assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /can't attach files/));
	assert.ok(await page.screen.findByRole("dialog", { name: "Camera" }));
	assert.ok(await page.screen.findByRole("link", { name: "Download" }));
	assert.equal(uploads.length, 0);
});

it("accumulates multiple snapshots without auto-send", async () => {
	const page = await openModal();
	for (let index = 0; index < 2; index += 1) {
		await openLiveModal(page);
		await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
		await waitFor(() => assert.equal(uploads.length, index + 1));
	}
	assert.deepEqual(sent, []);
});

it("attaches a snapshot in a start-screen composer", async () => {
	const page = await openModal({ session: false });
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
	await waitFor(() => assert.match(document.body.textContent ?? "", /photo-\d{4}-\d{2}-\d{2}-\d{6}\.jpg/));
	assert.deepEqual(sent, []);
});

it("discards and stops tracks when the tab is hidden or the composer unmounts", async () => {
	const page = await openModal();
	await openLiveModal(page);
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
	await openLiveModal(page);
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

it("handles camera disconnect without attaching", async () => {
	const page = await openModal();
	await openLiveModal(page);
	for (const track of streams[0]!.getTracks()) track.dispatchEvent(new Event("ended"));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/),
	);
	assert.equal(uploads.length, 0);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
	);
});
