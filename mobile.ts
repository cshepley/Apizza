// Pi Roam's public host-bridge registries identify an app shell without treating a narrow browser window as a phone.
// The phone rail is the framed phone shell's direct signal; native app channels and installed apps use phone form.

import { useNarrowViewport, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { HostKeepsSignIn, HostNeedsSeparateBar, HostPhoneRail } from "@earendil-works/pi-roam/v1/web/chrome";
import { isMobileApp } from "./mobile-logic.ts";

export function useMobileAppHidden(): boolean {
	const hosted = useRegistry(HostKeepsSignIn) === true;
	const nativeApp = useRegistry(HostNeedsSeparateBar) === true;
	const phoneRail = (useRegistry(HostPhoneRail) ?? null) !== null;
	const narrow = useNarrowViewport();
	const standalone = window.matchMedia("(display-mode: standalone)").matches;
	const coarse = window.matchMedia("(pointer: coarse)").matches;
	return isMobileApp({ hosted, nativeApp, phoneRail, narrow, standalone, coarse });
}
