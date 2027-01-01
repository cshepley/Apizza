# Apizza

**Take a webcam photo or record a short video and attach it to a Pi Roam message—deliberately, privately, and without auto-send.**

Apizza is a Pi Roam composer plugin for webcam still photos and short video with audio. It adds one composer button and a compact shared Camera modal with three icon controls for snapshots, recording, and discard, plus a contextual Attach button in review. Captures use the host's standard file mention/chip.

**Client support:** Apizza is currently intended for **browser tabs**. Mobile and desktop apps already provide photo and video capture in their own apps.

Repository: https://github.com/cshepley/Apizza

## Why Apizza?

- **A deliberate click, not a surprise recording.** Nothing starts until you open the camera and choose **Take photo** or **Start recording**.
- **A normal Pi Roam attachment.** Photos and videos become standard file chips you can review, mention, download, and send with your message.
- **Privacy by default.** The preview and snapshots request video only; the first Record action requests audio only. Apizza does not capture your screen, send automatically, or run AI/vision conversion.
- **Clear recovery.** Permission, camera, capture, playback, and attachment errors use a compact inline panel; an attachment fallback offers **Download** inside the panel.

## Requirements

- Pi Roam with composer plugin support (the plugin declares Pi Roam `^1.12.0` compatibility).
- A modern browser with `getUserMedia` support.
- A secure context: HTTPS or localhost.
- Camera permission for the Pi Roam site.

## Install from GitHub

From the Pi Roam **Plugins** page, choose **Add plugin** and paste the source, or run the CLI:

```sh
# Current video review branch
pi-roam plugin install 'git:github.com/cshepley/Apizza@feat/apizza-video'

# After the video iteration is merged, install the main branch instead
pi-roam plugin install 'git:github.com/cshepley/Apizza@main'
```

Then choose **Apply** in Pi Roam, or run:

```sh
pi-roam apply
```

The repository is public. Issues and pull requests are welcome—see [Contributing](CONTRIBUTING.md) for guidelines.

## Quick start

1. Open a Pi Roam session and focus the message composer.
2. Click **Open camera** to open the shared **Camera** modal and allow camera access.
3. Use the camera icon for **Take photo** or the red center button for **Start recording**. If several labeled devices are available, choose them in live preview.
4. In photo review, a small bottom-right PiP keeps the live camera visible for retake. The center blue check is **Attach photo**, the left camera is **Retake photo**, and the right trash is **Discard photo**. Discard returns to full live preview.
5. For video, the center button becomes a black **Stop recording** control; the 30-second cap still applies and clips shorter than two seconds are discarded. In review, a Stop-time poster and paused first frame appear; use the Play/Pause overlay, then the center blue check for **Attach video**. The left camera retakes and the right trash discards; both return to live preview. Audio plays only after Play preview and resets when the clip ends. Playback failures show a compact recovery panel.
6. Review the resulting file chip in your draft, then send the message when you are ready.

Snapshot review keeps the camera live for retake; Attach photo, Close, tab hide, unmount, or session change stops it. Video tracks stop when recording finishes, and Retake/Discard video opens a fresh video-only preview. Status text is visually hidden inside the modal while remaining available to assistive technology. Apizza never sends the message for you.

If the conversation cannot accept an attachment, Apizza keeps the photo available through a **Download** link instead.

See [the usage guide](docs/USAGE.md) for keyboard controls, mobile behavior, privacy, and troubleshooting.

## Mobile apps and browsers

Apizza hides its camera control and status in detected mobile app shells so the app's built-in Photos picker remains the capture path. Detection uses Pi Roam's public host-bridge registries plus narrow/coarse and installed-standalone signals.

Browser tabs—including narrow desktop windows and mobile browser tabs—keep the control and the normal permission errors. Current detection also hides native desktop app shells at narrow/coarse phone form. A wide, non-touch native desktop app shell can still show the control because it is not yet distinguished from the browser client; this is a known limitation until desktop apps hide plugin capture controls or detection is extended.

## Privacy and participant access

- The initial preview and snapshots use video only. The first Record action requests audio only and merges that track into the existing video stream, with echo cancellation and noise suppression where supported.
- Review uses a temporary in-memory blob and a small local poster captured at Stop. Apizza adds no server route, upload, or server-side media storage before the explicit **Attach** action; its small server facet only permits that local blob in Pi Roam's page media policy.
- Captured files use Pi Roam's standard file mention/chip and Files UI. Access follows the existing Pi Roam roles; Apizza does not create a separate permission model.
- Uploads land on the conversation's machine. Cross-machine mentions retain the host's machine/path and location requirements; Apizza does not add a separate cross-machine upload path.
- No dictation, wake word, Hex integration, AI/vision conversion, Markdown generation, or other post-capture processing is included.

## Troubleshooting

| What you see | What to try |
| --- | --- |
| Camera access is blocked | Allow camera access for this site in your browser settings, then try again. |
| Camera is busy or unavailable | Close other apps using the camera and retry. |
| No camera was found | Connect a camera and retry. |
| Secure-connection error | Open Pi Roam over HTTPS or localhost. |
| The tab was hidden | Reopen the preview and capture again; a hidden visible tab cancels by design. |
| The conversation cannot attach files | Use the **Download** link and attach the file through another Pi Roam path. |
| Recording is unsupported | Try a current Chrome/Chromium browser; still photo capture remains available. |
| The clip was too short | Record for at least two seconds before choosing Stop recording. |
| The clip is too large | Use **Download** for the clip and attach it through another Pi Roam path. |

## Development

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a real Chrome or Chromium page. Set `CHROMIUM_BIN` if your browser is not found automatically.

## Roadmap

- **Current:** webcam still photos with a live-review PiP and short video with audio, a Stop-time poster, standard attachment, and review before sending.
- **Final validation:** additional devices, participant-access checks, accessibility evidence, and user testing.

## License

MIT
