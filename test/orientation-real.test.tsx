import assert from "node:assert/strict";
import { it } from "node:test";
import { waitFor } from "@testing-library/dom";
import { openLiveModal, openModal, streams, uploads } from "./modal-helpers.tsx";

const RealMediaRecorder = globalThis.MediaRecorder;

it("real MediaRecorder preserves the raw camera orientation", async () => {
	assert.ok(RealMediaRecorder);
	const page = await openModal();
	Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: RealMediaRecorder });
	const audioContexts: AudioContext[] = [];
	// A tone keeps headless Chrome's MediaRecorder producing both tracks.
	const audioWithTone = () => {
		const audio = new AudioContext();
		audioContexts.push(audio);
		const destination = audio.createMediaStreamDestination();
		const oscillator = audio.createOscillator();
		oscillator.connect(destination);
		oscillator.start();
		return destination.stream;
	};
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 240;
	const context = canvas.getContext("2d");
	assert.ok(context);
	let drawing = true;
	let frame = 0;
	const draw = () => {
		if (!drawing) return;
		context.fillStyle = "red";
		context.fillRect(0, 0, 160, 240);
		context.fillStyle = "blue";
		context.fillRect(160, 0, 160, 240);
		frame = requestAnimationFrame(draw);
	};
	draw();
	const stream = canvas.captureStream(30);
	streams.push(stream);
	(stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void }).requestFrame?.();
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			if (constraints.video === false || (constraints.audio && !constraints.video)) return audioWithTone();
			return stream;
		},
	});
	await openLiveModal(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Start recording" }));
	await new Promise((resolve) => setTimeout(resolve, 2600));
	await page.user.click(await page.screen.findByRole("button", { name: "Stop recording" }));
	await page.screen.findByRole("button", { name: "Attach video" });
	await page.user.click(await page.screen.findByRole("button", { name: "Attach video" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	const url = URL.createObjectURL(uploads[0]!);
	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.src = url;
	document.body.append(video);
	await new Promise<void>((resolve, reject) => {
		video.onloadeddata = () => resolve();
		video.onerror = () => reject(new Error("recorded video could not be decoded"));
	});
	await video.play();
	await new Promise((resolve) => setTimeout(resolve, 600));
	video.pause();
	const output = document.createElement("canvas");
	output.width = video.videoWidth;
	output.height = video.videoHeight;
	const outputContext = output.getContext("2d");
	assert.ok(outputContext);
	outputContext.drawImage(video, 0, 0);
	const left = outputContext.getImageData(80, 120, 1, 1).data;
	const right = outputContext.getImageData(240, 120, 1, 1).data;
	assert.ok(left[0] > 150 && left[2] < 100, `left side should remain red: ${left}`);
	assert.ok(right[2] > 150 && right[0] < 100, `right side should remain blue: ${right}`);
	drawing = false;
	cancelAnimationFrame(frame);
	for (const audio of audioContexts) await audio.close();
	video.remove();
	URL.revokeObjectURL(url);
});
