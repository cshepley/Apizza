// The plugin's texts people read: the Camera control's labels, preview, status and errors. All user-facing strings live
// here, in English and German; components contain no hard-coded text.

import { apizzaPlugin } from "./plugin.ts";

export const messages = apizzaPlugin.messages({
	en: {
		camera: "Take a photo",
		cancelRequest: "Cancel camera request",
		takePhoto: "Take photo",
		cancel: "Cancel",
		previewNotice: "Camera is on while this preview is open.",
		waitingPermission: "Waiting for camera permission…",
		previewReady: "Camera is on. Frame your photo, then click Take photo.",
		photoAdded: "Photo added to your message. Review it and send when you're ready.",
		cameraClosed: "Camera closed.",
		dismiss: "Dismiss",
		download: "Download",
		permissionBlocked:
			"Camera access is blocked. Allow camera access for this site in your browser settings, then try again.",
		busy: "The camera is busy or unavailable. Close other apps using it, then try again.",
		noCamera: "No camera was found. Connect a camera and try again.",
		insecure: "The camera needs a secure connection (HTTPS or localhost). Open Pi Roam there and try again.",
		captureFailed: "Couldn't capture the photo. Try again.",
		attachUnavailable: "This conversation can't attach files.",
		photoTooLarge: "The photo is too large to attach.",
		tabHidden: "Camera closed because the tab was hidden.",
		unsupported: "The camera isn't supported in this browser. Try again in a modern browser.",
		cameraLabel: "Camera",
		browserDefault: "Browser default",
		deviceChanged: (label: string) => `Camera changed to ${label}.`,
		cameraDisconnected: "The camera was disconnected. Check your camera, then try again.",
		retry: "Click to try again.",
	},
	de: {
		camera: "Foto aufnehmen",
		cancelRequest: "Kameraanfrage abbrechen",
		takePhoto: "Foto aufnehmen",
		cancel: "Abbrechen",
		previewNotice: "Die Kamera ist an, solange diese Vorschau geöffnet ist.",
		waitingPermission: "Warte auf die Kameraerlaubnis…",
		previewReady: "Die Kamera ist an. Rahme dein Foto ein und klicke auf „Foto aufnehmen“.",
		photoAdded: "Foto zu deiner Nachricht hinzugefügt. Prüfe es und sende es, wenn du bereit bist.",
		cameraClosed: "Kamera geschlossen.",
		dismiss: "Schließen",
		download: "Herunterladen",
		permissionBlocked:
			"Der Kamerazugriff ist blockiert. Erlaube den Kamerazugriff für diese Seite in den Browsereinstellungen und versuche es erneut.",
		busy: "Die Kamera ist belegt oder nicht verfügbar. Schließe andere Apps, die sie verwenden, und versuche es erneut.",
		noCamera: "Keine Kamera gefunden. Verbinde eine Kamera und versuche es erneut.",
		insecure:
			"Die Kamera benötigt eine sichere Verbindung (HTTPS oder localhost). Öffne Pi Roam dort und versuche es erneut.",
		captureFailed: "Das Foto konnte nicht aufgenommen werden. Versuche es erneut.",
		attachUnavailable: "In diesem Gespräch können keine Dateien angehängt werden.",
		photoTooLarge: "Das Foto ist zu groß zum Anhängen.",
		tabHidden: "Kamera geschlossen, weil der Tab verborgen wurde.",
		unsupported: "Die Kamera wird in diesem Browser nicht unterstützt. Versuche es in einem modernen Browser erneut.",
		cameraLabel: "Kamera",
		browserDefault: "Standard des Browsers",
		deviceChanged: (label: string) => `Kamera gewechselt zu ${label}.`,
		cameraDisconnected: "Die Kamera wurde getrennt. Prüfe die Kamera und versuche es erneut.",
		retry: "Zum erneutem Versuch klicken.",
	},
});
