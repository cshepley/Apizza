import assert from "node:assert/strict";
import { it } from "node:test";
import { isMobileApp, type MobileAppSignals } from "../mobile-logic.ts";

const browser = {
	hosted: false,
	nativeApp: false,
	phoneRail: false,
	narrow: false,
	standalone: false,
	coarse: false,
} satisfies MobileAppSignals;

it("keeps a narrow browser window visible", () => {
	assert.equal(isMobileApp({ ...browser, narrow: true }), false);
});

it("keeps a coarse-pointer mobile browser visible", () => {
	assert.equal(isMobileApp({ ...browser, coarse: true }), false);
});

it("hides the framed phone shell even in landscape", () => {
	assert.equal(isMobileApp({ ...browser, hosted: true, phoneRail: true }), true);
});

it("hides a native app at phone form", () => {
	assert.equal(isMobileApp({ ...browser, hosted: true, nativeApp: true, narrow: true }), true);
	assert.equal(isMobileApp({ ...browser, hosted: true, nativeApp: true, coarse: true }), true);
});

it("leaves a wide, non-touch native desktop app visible", () => {
	assert.equal(isMobileApp({ ...browser, hosted: true, nativeApp: true }), false);
});

it("hides an installed standalone app at phone form", () => {
	assert.equal(isMobileApp({ ...browser, standalone: true, narrow: true }), true);
	assert.equal(isMobileApp({ ...browser, standalone: true, coarse: true }), true);
});

it("leaves a wide standalone desktop app visible", () => {
	assert.equal(isMobileApp({ ...browser, standalone: true }), false);
});
