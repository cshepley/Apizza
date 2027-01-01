# Apizza usage guide

Apizza adds webcam photo and short-video controls to the Pi Roam message composer. It is designed for deliberate captures, not background recording or automatic messages.

## What the current iteration does

- Opens one compact shared **Camera** modal with a video-only live preview after you click **Open camera**. The bottom row has exactly three icon buttons: camera, contextual record/Attach action, and trash.
- Lets you choose a camera when more than one is available.
- Captures a JPEG when you click **Take photo**.
- Attaches the photo through Pi Roam's standard file mention/chip.
- Leaves the message in your draft for review; Apizza never sends it for you.
- Keeps the camera live during snapshot review for retake and shows a small, non-interactive bottom-right PiP; Attach photo, Close, tab hide, unmount, or session change stops it.
- Captures and retakes snapshots from the same live stream; **Discard photo** returns to live preview with focus on **Take photo**.
- On the first **Start recording**, requests audio only and merges it into the existing video stream. Recording stops on a second click or the 30-second cap, with a two-second minimum.
- Offers paused review with a Stop-time poster and visible first frame, plus a **Play preview/Pause preview** overlay. In review, the center blue check is **Attach video**, the left camera is **Retake video**, and the right trash is **Discard video**. Audio starts only after Play preview and resets when the clip ends. Playback failures show a compact recovery panel. Retake focuses **Start recording**; Discard focuses **Take photo**.
- Attaches WebM or MP4 through the same standard file mention/chip path as photos.

## Keyboard and accessibility

- Open the shared modal with the single **Open camera** composer button. Focus moves to the camera-icon **Take photo** control in live preview.
- **Tab** and **Shift+Tab** cycle through the modal controls; the background is inert while the modal is open.
- **Escape** discards unattached media, closes the modal, and returns focus to the composer button. Photo and video reviews use their own discard announcements.
- For video, **Start recording** becomes **Stop recording**. Review focuses **Attach video**; the footer order is Retake video → Attach video → Discard video, with a separate Play/Pause overlay. Retake and Discard return to live preview with different focus targets.
- Status messages use one live region, which moves inside the modal while it is open and returns to the below slot on close. Its text is visually hidden inside the modal. Errors use a compact panel and an assertive alert; **Download** is keyboard reachable. The modal has no visible **Dismiss** control; the below-slot status retains it when the modal is closed.
- If attachment is unavailable, the **Download** link provides a fallback.

## Mobile apps and browsers

Apizza is intended for browser tabs. Detected mobile app shells hide Apizza so the app's built-in Photos picker can be used instead. Browser tabs keep the camera control, including narrow desktop windows and mobile browser tabs.

The detection rule uses Pi Roam's public host-bridge registries plus narrow/coarse and installed-standalone signals. Current detection also hides native desktop app shells at narrow/coarse phone form. A wide, non-touch native desktop app shell can still show the control because it is not yet distinguished from the browser client; this is a known limitation until desktop apps hide plugin capture controls or detection is extended.

## Privacy and files

- The initial preview and snapshots use video only. The first Record action requests audio only and merges it into the existing video stream, with echo cancellation and noise suppression where supported. Microphone denial leaves snapshots usable.
- Camera/microphone privacy and recording status are announced through the visually hidden live region rather than a visible helper paragraph. Video review omits the privacy notice because its tracks have stopped.
- Review uses a temporary in-memory blob and a small local poster captured at Stop, not an upload or server-side media file. Apizza's small server facet only permits that local blob in the page media policy; no clip is stored or attached until you explicitly choose **Attach**.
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

Hiding the tab during an open capture cancels and discards it by design, including a pending permission request. Reopen the camera and try again.

### The conversation cannot attach files

Apizza offers a **Download** link for the captured photo or video. Use that file through another Pi Roam attachment path if the conversation does not accept files.

### Video recording is unsupported or the clip is invalid

Try a current Chrome/Chromium browser. Clips shorter than two seconds are discarded with instructions to record longer. Clips over the size ceiling offer **Download**. Recorder, empty-clip, playback, and attachment errors remain visible in the compact panel; **Retry** returns to review when the clip is still available.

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
