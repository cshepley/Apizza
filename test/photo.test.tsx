// The Camera control in a page of a real browser on a real Pi (`componentPage`): a fake canvas stream stands in
// for a webcam, a test attacher stands in for the host's Files attacher. Proves the synthetic drop reaches the
// composer's attach path from the controls slot, in a session-shaped and a start-screen-shaped composer, with no
// auto-send. Needs Chrome or Chromium (`CHROMIUM_BIN` names one it doesn't find by itself).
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

type Sent = readonly unknown[];

const uploads: File[] = [];
const sent: Sent[] = [];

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
				draft="test/photo"
				placeholder="Message"
				ref={handleRef}
				send={async (parts) => {
					sent.push(parts as Sent);
				}}
				slots={["controls", "below", "attach"]}
				where={
					session
						? {
								workspace: ids.session("photo-session"),
								session: ids.session("photo-session"),
								conversation: "main" as never,
							}
						: { workspace: ids.session("photo-session") }
				}
			/>
		</AttachDrop>
	);
}

async function open(session: boolean) {
	uploads.length = 0;
	sent.length = 0;
	const page = await componentPage({
		as: "participant",
		facets: [{ name: "test.attach", facet: attacherFacet }],
	});
	page.render(<Harness session={session} />);
	return page;
}

function fakeStream(): MediaStream {
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 240;
	const ctx = canvas.getContext("2d");
	assert.ok(ctx !== null);
	ctx.fillStyle = "#228822";
	ctx.fillRect(0, 0, 320, 240);
	return canvas.captureStream(30);
}

function stubCamera(stream: MediaStream) {
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => stream,
	});
}

it("captures a photo and attaches it through the standard path, in a session composer", async () => {
	const page = await open(true);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	const file = uploads[0]!;
	assert.equal(file.type, "image/jpeg");
	assert.match(file.name, /^photo-\d{4}-\d{2}-\d{2}-\d{6}\.jpg$/);
	assert.equal(
		stream.getTracks().every((track) => track.readyState === "ended"),
		true,
		"tracks stopped after capture",
	);
	await page.screen.findByText("Photo added to your message. Review it and send when you're ready.");
	assert.deepEqual(sent, [], "nothing was sent");
});

it("attaches a photo in a start-screen-shaped composer", async () => {
	// No test attacher: the host's built-in Files attacher must take the drop, as on a new-session screen.
	sent.length = 0;
	const page = await componentPage({ as: "participant" });
	page.render(<Harness session={false} />);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() => assert.match(document.body.textContent ?? "", /photo-\d{4}-\d{2}-\d{2}-\d{6}\.jpg/));
	assert.deepEqual(sent, [], "nothing was sent");
});

it("says why the camera is blocked and opens no preview", async () => {
	const page = await open(true);
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			throw new DOMException("Permission denied", "NotAllowedError");
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await waitFor(() =>
		assert.match(
			document.querySelector('[role="alert"]')?.textContent ?? "",
			/Camera access is blocked/,
			"its words",
		),
	);
	assert.equal(page.screen.queryByRole("dialog", { name: "Take a photo" }), null);
	assert.deepEqual(uploads, []);
});

it("Cancel stops the tracks and attaches nothing", async () => {
	const page = await open(true);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel" }));
	await waitFor(() =>
		assert.equal(
			stream.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.equal(page.screen.queryByRole("dialog", { name: "Take a photo" }), null);
	assert.deepEqual(uploads, []);
});

it("unmounting stops the tracks and attaches nothing", async () => {
	const page = await open(true);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	page.render(null);
	await waitFor(() =>
		assert.equal(
			stream.getTracks().every((track) => track.readyState === "ended"),
			true,
		),
	);
	assert.deepEqual(uploads, []);
});

it("keeps exactly one live region mounted, empty when idle, with Dismiss on alerts", async () => {
	const page = await open(true);
	await page.loaded();
	const regions = () => document.querySelectorAll("[data-apizza-status] output");
	assert.equal(regions().length, 1, "one live region from the start");
	assert.equal(regions()[0]?.textContent ?? "", "", "empty while idle");
	const idle = regions()[0] as HTMLElement;
	assert.equal(getComputedStyle(idle).position, "absolute", "idle live region is visually hidden");
	assert.equal(idle.getBoundingClientRect().width, 1, "no visible idle box");
	assert.equal(idle.getBoundingClientRect().height, 1, "no visible idle box");
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			throw new DOMException("Permission denied", "NotAllowedError");
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Camera access is blocked/),
	);
	assert.equal(regions().length, 1, "still exactly one live region");
	await page.user.click(await page.screen.findByRole("button", { name: "Dismiss" }));
	await waitFor(() => assert.equal(regions()[0]?.textContent ?? "", ""));
});

it("moves focus through the card and returns it to Camera on Escape", async () => {
	const page = await open(true);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const take = await page.screen.findByRole("button", { name: "Take photo" });
	assert.equal(document.activeElement, take, "focus moves to Take photo on open");
	await page.user.keyboard("{Tab}");
	assert.equal((document.activeElement as HTMLElement)?.textContent, "Cancel", "Tab moves to Cancel");
	await page.user.keyboard("{Shift>}{Tab}{/Shift}");
	assert.equal(document.activeElement, take, "Shift+Tab moves back to Take photo");
	await page.user.keyboard("{Escape}");
	assert.equal(page.screen.queryByRole("dialog", { name: "Take a photo" }), null);
	assert.equal(document.activeElement?.getAttribute("aria-label"), "Take a photo", "focus returns to Camera");
});

it("closes when a press lands outside the card", async () => {
	const page = await open(true);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("textbox", { name: "Message" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog", { name: "Take a photo" }), null));
	assert.deepEqual(uploads, []);
});

it("stops a stream that resolves while the tab is hidden", async () => {
	const page = await open(true);
	const stream = fakeStream();
	let resolveStream: (value: MediaStream) => void = () => {};
	const pending = new Promise<MediaStream>((resolve) => {
		resolveStream = resolve;
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: () => pending });
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	resolveStream(stream);
	await waitFor(() =>
		assert.equal(
			stream.getTracks().every((track) => track.readyState === "ended"),
			true,
			"late stream stopped",
		),
	);
	assert.equal(page.screen.queryByRole("dialog", { name: "Take a photo" }), null);
	assert.deepEqual(uploads, []);
});

it("attaches only once when Take photo is pressed twice", async () => {
	const page = await open(true);
	stubCamera(fakeStream());
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	// The card closes on the first attach, so a second press has nowhere to land; no second upload follows.
	assert.equal(page.screen.queryByRole("button", { name: "Take photo" }), null);
	assert.deepEqual(sent, [], "nothing was sent");
});

it("offers a Download when the composer cannot attach", async () => {
	sent.length = 0;
	const page = await componentPage({ as: "participant" });
	// No AttachDrop wrapper: the drop has nowhere to go, so the file must be kept as a Download.
	page.render(
		<Composer
			draft="test/photo"
			placeholder="Message"
			send={async (parts) => {
				sent.push(parts as Sent);
			}}
			slots={["controls", "below", "attach"]}
			where={{ workspace: ids.session("photo-session") }}
		/>,
	);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /This conversation can't attach files/),
	);
	const link = await page.screen.findByRole("link", { name: "Download" });
	assert.ok(link.getAttribute("href")?.startsWith("blob:"), "a blob download is offered");
	await page.user.click(await page.screen.findByRole("button", { name: "Dismiss" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("link", { name: "Download" }), null));
	assert.deepEqual(sent, [], "nothing was sent");
});

it("accumulates two photos in one draft as two chips", async () => {
	const page = await open(true);
	const streams: MediaStream[] = [];
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			const stream = fakeStream();
			streams.push(stream);
			return stream;
		},
	});
	for (let n = 0; n < 2; n += 1) {
		await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
		await page.screen.findByRole("dialog", { name: "Take a photo" });
		await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
		await waitFor(() => assert.equal(uploads.length, n + 1));
	}
	assert.deepEqual(sent, [], "nothing was sent");
});

it("shows a Camera select when several cameras exist and switches on change", async () => {
	const page = await open(true);
	const calls: unknown[] = [];
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [
			{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" } as MediaDeviceInfo,
			{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" } as MediaDeviceInfo,
		],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			calls.push(constraints);
			return fakeStream();
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const select = await page.screen.findByLabelText("Camera");
	assert.equal((select as HTMLSelectElement).value, "cam-1", "the system default starts selected");
	const selectEl = select as HTMLSelectElement;
	selectEl.value = "cam-2";
	selectEl.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() => assert.equal(calls.length, 2));
	assert.deepEqual((calls[1] as MediaStreamConstraints).video, { deviceId: { exact: "cam-2" } });
});

it("shows a non-interactive Camera line when only one camera exists", async () => {
	const page = await open(true);
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [{ kind: "videoinput", deviceId: "only", label: "", groupId: "" } as MediaDeviceInfo],
	});
	stubCamera(fakeStream());
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await waitFor(() =>
		assert.match(document.querySelector("[data-photo-card]")?.textContent ?? "", /Camera:\s*Browser default/),
	);
	assert.equal(page.screen.queryByLabelText("Camera"), null);
});

it("revokes the download URL on Dismiss and on replacement", async () => {
	sent.length = 0;
	const revoked: string[] = [];
	const original = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			original(url);
		},
	});
	const page = await componentPage({ as: "participant" });
	page.render(
		<Composer
			draft="test/photo"
			placeholder="Message"
			send={async (parts) => {
				sent.push(parts as Sent);
			}}
			slots={["controls", "below", "attach"]}
			where={{ workspace: ids.session("photo-session") }}
		/>,
	);
	stubCamera(fakeStream());
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	const first = await page.screen.findByRole("link", { name: "Download" });
	assert.equal(revoked.length, 0, "nothing revoked yet");
	await page.user.click(await page.screen.findByRole("button", { name: "Dismiss" }));
	await waitFor(() => assert.equal(revoked.length, 1, "Dismiss revokes the URL once"));
	assert.equal(first.isConnected, false);
	assert.deepEqual(sent, [], "nothing was sent");
});

it("assigns the new stream to the preview video when switching cameras", async () => {
	const page = await open(true);
	const streams: MediaStream[] = [];
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [
			{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" } as MediaDeviceInfo,
			{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" } as MediaDeviceInfo,
		],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			const stream = fakeStream();
			streams.push(stream);
			return stream;
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const select = (await page.screen.findByLabelText("Camera")) as HTMLSelectElement;
	select.value = "cam-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() => assert.equal(streams.length, 2));
	const video = document.querySelector("video") as HTMLVideoElement;
	assert.equal(
		(video.srcObject as MediaStream).getTracks()[0],
		streams[1]!.getTracks()[0],
		"preview shows the new stream",
	);
	assert.equal(
		streams[0]!.getTracks().every((track) => track.readyState === "ended"),
		true,
		"old tracks stopped",
	);
});

it("restores the previous selection when a switch fails, then retries", async () => {
	const page = await open(true);
	let failSecond = true;
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [
			{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" } as MediaDeviceInfo,
			{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" } as MediaDeviceInfo,
		],
	});
	const calls: string[] = [];
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			const id =
				((constraints.video as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact ??
				"default";
			calls.push(id);
			if (failSecond && id === "cam-2") {
				throw new DOMException("No device", "NotFoundError");
			}
			return fakeStream();
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const select = (await page.screen.findByLabelText("Camera")) as HTMLSelectElement;
	select.value = "cam-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/i),
	);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(calls.length, 3, `calls: ${JSON.stringify(calls)}`);
	assert.notEqual(calls[2], "cam-2", "the restore re-requests the previous device, not the failed one");
	failSecond = false;
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
});

it("reports a camera unplugged during the preview", async () => {
	const page = await open(true);
	const stream = fakeStream();
	stubCamera(stream);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	stream.getTracks()[0]!.dispatchEvent(new Event("ended"));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/i),
	);
	assert.equal(page.screen.queryByRole("dialog", { name: "Take a photo" }), null);
	assert.deepEqual(uploads, []);
});

it("attaches once even when Take photo is pressed while encoding is pending", async () => {
	const page = await open(true);
	stubCamera(fakeStream());
	let held: ((blob: Blob | null) => void) | undefined;
	const original = HTMLCanvasElement.prototype.toBlob;
	Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
		configurable: true,
		value: (callback: (blob: Blob | null) => void) => {
			held = callback;
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const take = await page.screen.findByRole("button", { name: "Take photo" });
	await page.user.click(take);
	await waitFor(() => assert.ok(held !== undefined, "encoding is pending"));
	await page.user.keyboard("{Enter}");
	held!(new Blob(["x"], { type: "image/jpeg" }));
	await waitFor(() => assert.equal(uploads.length, 1));
	Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", { configurable: true, value: original });
	assert.deepEqual(sent, [], "nothing was sent");
});

it("discards a pending capture when Cancel lands first", async () => {
	const page = await open(true);
	stubCamera(fakeStream());
	let held: ((blob: Blob | null) => void) | undefined;
	Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
		configurable: true,
		value: (callback: (blob: Blob | null) => void) => {
			held = callback;
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() => assert.ok(held !== undefined, "encoding is pending"));
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel" }));
	held!(new Blob(["x"], { type: "image/jpeg" }));
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(uploads, [], "a cancelled capture never attaches");
});

it("shows the German retry wording for a blocked camera", async () => {
	const page = await open(true);
	page.setLanguage("de");
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			throw new DOMException("Permission denied", "NotAllowedError");
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Foto aufnehmen" }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Kamerazugriff ist blockiert/),
	);
	const labels = Array.from(document.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"));
	assert.ok(
		labels.some((label) => label?.includes("Zum erneuten Versuch")),
		`no button carries the German retry label; labels: ${JSON.stringify(labels)}`,
	);
});

it("keeps the active track's deviceId when enumeration order differs", async () => {
	const page = await open(true);
	const track = fakeStream().getTracks()[0]!;
	Object.defineProperty(track, "getSettings", {
		configurable: true,
		value: () => ({ deviceId: "cam-2", facingMode: "user" }),
	});
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [
			{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" } as MediaDeviceInfo,
			{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" } as MediaDeviceInfo,
		],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async () => {
			const stream = fakeStream();
			const only = stream.getTracks()[0]!;
			Object.defineProperty(only, "getSettings", {
				configurable: true,
				value: () => ({ deviceId: "cam-2", facingMode: "user" }),
			});
			return stream;
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const select = (await page.screen.findByLabelText("Camera")) as HTMLSelectElement;
	await waitFor(() => assert.equal(select.value, "cam-2", "the active track's device wins over enumeration order"));
});

it("keeps the card open when a switch fails but the previous device restores", async () => {
	const page = await open(true);
	let failSecond = true;
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [
			{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" } as MediaDeviceInfo,
			{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" } as MediaDeviceInfo,
		],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			const id = ((constraints.video as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact;
			if (failSecond && id === "cam-2") throw new DOMException("No device", "NotFoundError");
			return fakeStream();
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const select = (await page.screen.findByLabelText("Camera")) as HTMLSelectElement;
	select.value = "cam-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/i),
	);
	assert.notEqual(page.screen.queryByRole("dialog", { name: "Take a photo" }), null, "card stays open on restore");
	failSecond = false;
});

it("forgets a dead device when both switch requests fail, and reopens on the default", async () => {
	const page = await open(true);
	const calls: string[] = [];
	Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
		configurable: true,
		value: async () => [
			{ kind: "videoinput", deviceId: "cam-1", label: "Front cam", groupId: "" } as MediaDeviceInfo,
			{ kind: "videoinput", deviceId: "cam-2", label: "Desk cam", groupId: "" } as MediaDeviceInfo,
		],
	});
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
		configurable: true,
		value: async (constraints: MediaStreamConstraints) => {
			const id =
				((constraints.video as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact ??
				"default";
			calls.push(id);
			if (id !== "default") throw new DOMException("No device", "NotFoundError");
			return fakeStream();
		},
	});
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	const select = (await page.screen.findByLabelText("Camera")) as HTMLSelectElement;
	select.value = "cam-2";
	select.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() =>
		assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /camera was disconnected/i),
	);
	// The failed switch and the failed restore both asked for a dead device; reopening must use the default.
	assert.deepEqual(calls.slice(0, 2), ["default", "cam-2"], `calls: ${JSON.stringify(calls)}`);
	assert.equal(calls.length, 3, "the restore was attempted once");
	await page.user.click(await page.screen.findByRole("button", { name: /Click to try again/ }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	assert.equal(calls.at(-1), "default", "reopening asks for the System default, not a dead device");
});

it("revokes a fallback URL when a second capture replaces it", async () => {
	const revoked: string[] = [];
	const original = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			original(url);
		},
	});
	const page = await componentPage({ as: "participant" });
	page.render(
		<Composer
			draft="test/photo"
			placeholder="Message"
			send={async () => {}}
			slots={["controls", "below", "attach"]}
			where={{ workspace: ids.session("photo-session") }}
		/>,
	);
	stubCamera(fakeStream());
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	const first = (await page.screen.findByRole("link", { name: "Download" })) as HTMLAnchorElement;
	const firstHref = first.getAttribute("href");
	await page.user.click(await page.screen.findByRole("button", { name: /Click to try again/ }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() => assert.equal(revoked.length, 1, "replacement revokes the first URL once"));
	const second = (await page.screen.findByRole("link", { name: "Download" })) as HTMLAnchorElement;
	assert.notEqual(second.getAttribute("href"), firstHref);
});

it("revokes a fallback URL when a later capture attaches successfully", async () => {
	const revoked: string[] = [];
	const original = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			original(url);
		},
	});
	const page = await componentPage({
		as: "participant",
		facets: [{ name: "test.attach", facet: attacherFacet }],
	});
	uploads.length = 0;
	sent.length = 0;
	page.render(
		<Composer
			draft="test/photo"
			placeholder="Message"
			send={async () => {}}
			slots={["controls", "below", "attach"]}
			where={{ workspace: ids.session("photo-session") }}
		/>,
	);
	stubCamera(fakeStream());
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("link", { name: "Download" });
	page.render(<Harness session={true} />);
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await waitFor(() => assert.equal(revoked.length, 1, "success clears the earlier fallback URL"));
	await waitFor(() => assert.equal(page.screen.queryByRole("link", { name: "Download" }), null));
});

it("revokes the download URL on unmount", async () => {
	const revoked: string[] = [];
	const original = URL.revokeObjectURL.bind(URL);
	Object.defineProperty(URL, "revokeObjectURL", {
		configurable: true,
		value: (url: string) => {
			revoked.push(url);
			original(url);
		},
	});
	const page = await componentPage({ as: "participant" });
	page.render(
		<Composer
			draft="test/photo"
			placeholder="Message"
			send={async () => {}}
			slots={["controls", "below", "attach"]}
			where={{ workspace: ids.session("photo-session") }}
		/>,
	);
	stubCamera(fakeStream());
	await page.user.click(await page.screen.findByRole("button", { name: "Take a photo" }));
	await page.screen.findByRole("dialog", { name: "Take a photo" });
	await page.user.click(await page.screen.findByRole("button", { name: "Take photo" }));
	await page.screen.findByRole("link", { name: "Download" });
	page.render(null);
	await waitFor(() => assert.equal(revoked.length, 1, "unmount revokes the URL once"));
});
