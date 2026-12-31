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
