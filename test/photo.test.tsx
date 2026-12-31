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
	assert.equal(document.activeElement?.textContent, "Take snapshot");
});

it("attaches a snapshot through the standard path and stops tracks", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take snapshot" }));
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
	await page.user.click(await page.screen.findByRole("button", { name: "Take snapshot" }));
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
	await page.screen.findByRole("button", { name: "Take snapshot" });
	assert.equal(uploads.length, 0);
	Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: originalRevoke });
});

it("returns to live preview after Discard photo", async () => {
	const page = await openModal();
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take snapshot" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Discard photo" }));
	await page.screen.findByRole("button", { name: "Take snapshot" });
	assert.ok(await page.screen.findByRole("dialog", { name: "Camera" }));
	assert.equal(uploads.length, 0);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "live"),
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
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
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
	await page.user.click(await page.screen.findByRole("button", { name: "Click to try again." }));
	await page.screen.findByRole("button", { name: "Take snapshot" });
});

it("keeps the modal open with Download when attachment is unavailable", async () => {
	const page = await openModal({ attach: false });
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take snapshot" }));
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
		await page.user.click(await page.screen.findByRole("button", { name: "Take snapshot" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Attach photo" }));
		await waitFor(() => assert.equal(uploads.length, index + 1));
	}
	assert.deepEqual(sent, []);
});

it("attaches a snapshot in a start-screen composer", async () => {
	const page = await openModal({ session: false });
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Take snapshot" }));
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
