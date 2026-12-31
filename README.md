# Apizza

**Take a webcam photo and attach it to a Pi Roam message—deliberately, privately, and without auto-send.**

Apizza is a Pi Roam composer plugin for webcam still photos. The current iteration adds a camera control, an anchored preview, JPEG capture, and the host's standard file mention/chip. Video capture with audio is the next iteration.

Repository: https://github.com/cshepley/Apizza

## Why Apizza?

- **A deliberate click, not a surprise recording.** Nothing starts until you open the camera and choose **Take photo**.
- **A normal Pi Roam attachment.** The photo becomes a standard file chip you can review, mention, download, and send with your message.
- **Privacy by default.** Photo capture requests video only. It does not capture your screen, record audio, send automatically, or run AI/vision conversion.
- **Clear recovery.** Permission, camera, capture, and attachment errors stay visible with **Dismiss**; an attachment fallback offers **Download**.

## Requirements

- Pi Roam with composer plugin support (the plugin declares Pi Roam `^1.12.0` compatibility).
- A modern browser with `getUserMedia` support.
- A secure context: HTTPS or localhost.
- Camera permission for the Pi Roam site.

## Install from GitHub

From the Pi Roam **Plugins** page, choose **Add plugin** and paste the source, or run the CLI:

```sh
# Current photo review branch
pi-roam plugin install 'git:github.com/cshepley/Apizza@feat/apizza-photo'

# After the photo iteration is merged, install the main branch instead
pi-roam plugin install 'git:github.com/cshepley/Apizza@main'
```

Then choose **Apply** in Pi Roam, or run:

```sh
pi-roam apply
```

The repository is public. External pull requests are not accepted at this time; please use the issue tracker for feedback.

## Quick start

1. Open a Pi Roam session and focus the message composer.
2. Click the **Take a photo** camera/image control.
3. Allow camera access when your browser asks. If several cameras are available, choose one in the preview.
4. Frame the shot and click **Take photo**.
5. Review the resulting file chip in your draft, then send the message when you are ready.

The camera stops when you capture, cancel, close the preview, hide the tab, or leave the composer. Apizza never sends the message for you.

If the conversation cannot accept an attachment, Apizza keeps the photo available through a **Download** link instead.

See [the usage guide](docs/USAGE.md) for keyboard controls, mobile behavior, privacy, and troubleshooting.

## Mobile apps and browsers

Apizza hides its camera control and status in detected mobile app shells so the app's built-in Photos picker remains the capture path. Detection uses Pi Roam's public host-bridge registries plus narrow/coarse and installed-standalone signals.

Browser tabs—including narrow desktop windows and mobile browser tabs—keep the control and the normal permission errors. A native desktop app with a coarse pointer or a narrow window is also hidden by the native-app phone-form rule; this is a known iteration-1 limitation.

## Privacy and participant access

- Photo capture uses a video-only media stream; still photos do not record audio.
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

- **Current:** webcam still photo capture and standard attachment.
- **Next:** short video with audio, a 30-second cap, and a review step before attachment.
- **Final validation:** additional devices, participant-access checks, accessibility evidence, and user testing.

## License

MIT
