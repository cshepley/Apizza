// Mobile-app detection is deliberately separate from viewport layout. A narrow browser window is still a browser;
// the host bridge and installed-app signals identify the app shell where live camera capture is not offered.

export type MobileAppSignals = {
	readonly hosted: boolean;
	readonly nativeApp: boolean;
	readonly phoneRail: boolean;
	readonly narrow: boolean;
	readonly standalone: boolean;
	readonly coarse: boolean;
};

/** Whether Apizza should stay hidden because the phone app already provides its own photo picker. */
export function isMobileApp(signals: MobileAppSignals): boolean {
	const phoneForm = signals.narrow || signals.coarse;
	return (
		signals.phoneRail ||
		(signals.hosted && signals.nativeApp && phoneForm) ||
		(!signals.hosted && signals.standalone && phoneForm)
	);
}
