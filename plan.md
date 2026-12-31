# Apizza implementation plan — shared webcam photo + short video modal

**Status:** Shared-modal redesign implemented on `feat/apizza-video`; PR #3 is open and on hold pending fresh UX and Developer review. Cshepley gives final merge approval.

**Repository:** https://github.com/cshepley/Apizza (public; external PRs are not currently accepted)

**Plugin:** `cshepley.apizza`

**Implementation PR:** https://github.com/cshepley/Apizza/pull/3

**Canvas:** `01a2ca0d-4f6b-74ff-bd35-184c6a6b9954`

## 1. Scope and non-goals

- Add deliberate webcam still capture and short video with audio to the Pi Roam composer.
- Use one composer button and one shared Camera modal for both media types.
- Attach captured files through Pi Roam's standard file-mention/chip and Files flow; never auto-send.
- Support general development visual workflows, including webcam photos of screens, UI, errors, diagrams, hardware, and whiteboards. This is webcam capture, not OS/window screen capture.
- Keep capture local and privacy-conscious. No capture or permission request occurs on page load.
- Provide accessible states, persistent errors, keyboard operation, and English/German strings in `messages.ts`.
- No dictation, wake word, Hex integration, AI/vision conversion, Markdown generation, automatic cookbook organization, or other post-capture processing.
- No custom attacher, direct pushes to `main`/`master`, or server-side transcription pipeline.

## 2. Shared interaction

- The composer control is **Open camera**. It opens a true modal with `role="dialog"`, `aria-modal="true"`, a focus trap, and an inert application root.
- Live preview has a camera-icon **Take photo** control and a distinct **Start recording** control. Device selectors appear only in live preview.
- Permission requests have a dedicated **Waiting for camera permission…** view with one focused **Cancel camera request** button and no capture controls or privacy notice.
- Snapshot capture and retake use the same live stream. Photo review offers **Attach photo**, camera-icon **Retake photo**, **Discard photo**, and **Close**. Discard returns to live preview; Close/Escape discards and closes.
- The first **Start recording** requests audio only and merges that track into the existing video stream. Microphone denial leaves snapshots usable.
- Recording toggles Start/Stop, with a single-fire 30-second cap and a two-second minimum. Review offers **Play preview/Pause preview**, **Attach video**, **Retake video**, **Discard video**, and **Close**.
- Retake video returns to live preview with focus on **Start recording** and a ready-to-record announcement. Discard video returns with focus on **Take photo** and a discarded announcement. Both use a cancellable **Opening camera…** transition and preserve the selected camera.
- The single live region moves inside the modal while open and returns to the below slot on close. Errors use an assertive alert with **Dismiss**; attachment fallback includes a keyboard-reachable **Download** link.
- The visible privacy notice is **Camera is on while this window is open** before audio and **Camera and microphone are on while this window is open** once audio is live. Photo review retains the appropriate notice; video review omits it after tracks stop.

## 3. Capture and attachment pipeline

1. Request video only for the initial preview and snapshots. Do not request the microphone for a still image or for a camera-only device switch.
2. Draw the current video frame to a canvas, cap the long edge at 1920 px, and encode JPEG quality 0.9 with a generated timestamp filename.
3. Keep the snapshot stream live only for review/retake. Attach, Close, tab hide, unmount, or session change stops it; Discard photo returns to the same live preview.
4. Probe video codecs in this order: WebM VP9+Opus, WebM VP8+Opus, WebM, MP4 AVC+AAC, MP4. Use a 250 ms MediaRecorder timeslice and generated `.webm` or `.mp4` filenames.
5. Enforce the 30-second cap with `performance.now()` and a single-fire guard. Stop the recorder and tracks, then assemble the final blob after the final chunk flushes. Discard clips under two seconds and empty clips.
6. Attach through the standard synthetic-drop path in session and start-screen composers. No custom `FileAttacherView` or attach-slot attacher.
7. Enforce a client-side 25 MB ceiling. Attachment failure or oversize media keeps the modal open with persistent alert, **Download**, and **Dismiss**.
8. Stop recorder, tracks, timers, and object URLs on attach, close, tab hide, unmount, session change, and cancellation. Late permission/stream results must stop their tracks and never reopen the modal.

## 4. Device and privacy behavior

- Camera switching before audio is enabled requests video only, so it does not prompt for the microphone.
- An explicit microphone switch may request audio; after audio is active, device switches preserve exactly one audio track and Record does not request audio again.
- Device selectors are hidden during recording, finishing, and review. Disconnected-device errors retain the modal with retry/close actions.
- No screen capture, dictation, wake word, AI/vision conversion, or post-capture processing is included.
- Captured files use the host's standard roles and Files UI; Apizza does not create a separate permission model.

## 5. Validation status

Automated checks on the shared-modal implementation:

- `npm run check` — passed.
- `npm test` — 7/7 passed.
- `npm run test:page` — 39/39 passed: 11 photo-modal, 15 video-modal, and 13 shared-modal regression tests.
- Regression coverage includes pending permission cancellation (Escape, Close, tab hidden), late-stream cleanup, camera-icon controls, photo announcements/focus, microphone privacy, distinct video Retake/Discard, no early microphone request, audio-track reuse, error focus, Download/Dismiss keyboard access, delayed retake cancellation, Retry stream cleanup, hidden-tab error cleanup, error privacy notices, and photo-review disconnect handling.
- Real Acer A640 shared-modal snapshot and video+audio runs passed; tracks stopped.
- Real 30-second auto-stop fired at approximately 30.0 seconds; Discard returned to live preview.
- Attached WebM opened in Pi Files at 1280×720 and played with decoded audio.
- Secret scan found no high-confidence secrets.

## 6. Remaining evidence before merge

- Fresh UX and Developer sign-offs on the same latest implementation commit; any new push voids prior sign-offs.
- Full shared-modal state screenshot set or short GIF, including requesting, denied, live preview, photo review, recording, finishing, video review, errors, Download, and disconnect/tab-hidden states.
- Screen-reader check of the relocated live region and announcements, or Cshepley's written waiver.
- Physical additional webcam and real multi-camera/microphone selector testing, including no early microphone prompt.
- Host-role and cross-user participant testing, deferred by Cshepley to around 10 a.m.; no timed reminder tool is available.
- Actual phone-app hiding verification and final evidence/waiver record in the PR description.

## 7. Review and merge workflow

1. Work on `feat/apizza-video`; changes to `main`/`master` require a GitHub PR.
2. Both Seniors review the same latest commit. Because GitHub cannot approve a self-authored PR, sign-offs are posted as clearly labeled PR comments (`UX-SIGNOFF` / `DEV-SIGNOFF`), not GitHub approvals.
3. Any subsequent push voids both sign-offs until reconfirmed.
4. Cshepley gives final approval before merge. PR #3 remains **ON HOLD — do not merge** until then.
