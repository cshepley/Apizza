# Apizza usage guide

Apizza adds webcam photo and short-video controls to the Pi Roam message composer. It is designed for deliberate captures, not background recording or automatic messages.

## What the current iteration does

- Opens one shared **Camera** modal with a video-only live preview after you click **Take a photo**.
- Lets you choose a camera when more than one is available.
- Captures a JPEG when you click **Take photo**.
- Attaches the photo through Pi Roam's standard file mention/chip.
- Leaves the message in your draft for review; Apizza never sends it for you.
- Stops camera tracks when you capture, cancel, close the preview, hide the tab, or leave the composer.
- Captures and retakes snapshots from the same live stream; **Discard photo** returns to live preview.
- On the first **Start recording**, requests audio only and merges it into the existing video stream. Recording stops on a second click or the 30-second cap, with a two-second minimum.
- Offers paused review with **Play preview/Pause preview**, then **Attach video**, **Retake**, or **Discard**. Audio starts only after you choose Play preview.
- Attaches WebM or MP4 through the same standard file mention/chip path as photos.

## Keyboard and accessibility

- Open the shared modal with the single **Take a photo** composer button. Focus moves to **Take snapshot** in live preview.
- **Tab** and **Shift+Tab** cycle through the modal controls; the background is inert while the modal is open.
- **Escape** discards unattached media, closes the modal, and returns focus to the composer button.
- For video, **Start recording** becomes **Stop recording**. Review focuses **Attach video**; Tab order is Play preview → Attach video → Retake → Discard. Retake and Discard return to live preview.
- Status messages use one below-slot live region. Errors use an assertive alert with a **Dismiss** button.
- If attachment is unavailable, the **Download** link provides a fallback.

## Mobile apps and browsers

Detected mobile app shells hide Apizza so the app's built-in Photos picker can be used instead. Browser tabs keep the camera control, including narrow desktop windows and mobile browser tabs.

The detection rule uses Pi Roam's public host-bridge registries plus narrow/coarse and installed-standalone signals. A native desktop app with a coarse pointer or a narrow window is also hidden; this is a known limitation of the current iteration.

## Privacy and files

- The initial preview and snapshots use video only. The first Record action requests audio only and merges it into the existing video stream, with echo cancellation and noise suppression where supported. Microphone denial leaves snapshots usable.
- Apizza does not capture your screen or send a photo automatically.
- Captured files use Pi Roam's standard file mention/chip and Files UI. Existing Pi Roam roles determine participant access.
- Uploads land on the conversation's machine. Cross-machine mentions retain the host's machine/path and location requirements; Apizza does not add a separate upload or permission path.
- No dictation, wake word, Hex integration, AI/vision conversion, Markdown generation, or other post-capture processing is included.

## Troubleshooting

### Camera access is blocked

Allow camera access for the Pi Roam site in your browser settings, then try again. In a mobile app, use the app's built-in Photos picker instead.

### The camera is busy or unavailable

Close other apps using the camera and retry. If no camera is found, connect one and retry.

### The browser reports an insecure connection

Open Pi Roam over HTTPS or localhost. Camera capture requires a secure context.

### The tab was hidden

A visible tab hidden during preview cancels and discards the capture by design. Reopen the preview and try again.

### The conversation cannot attach files

Apizza offers a **Download** link for the captured photo or video. Use that file through another Pi Roam attachment path if the conversation does not accept files.

### Video recording is unsupported or the clip is invalid

Try a current Chrome/Chromium browser. Clips shorter than two seconds are discarded with instructions to record longer. Clips over the size ceiling offer **Download**. Recorder, empty-clip, and attachment errors remain visible with **Dismiss**.

## Development and validation

From the repository folder:

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

The page tests need Chrome or Chromium. Set `CHROMIUM_BIN` if your browser is not found automatically.

See the [README](../README.md) for installation and the current roadmap.
