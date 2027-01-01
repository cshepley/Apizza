# Apizza implementation plan — compact webcam photo + short video modal

**Status:** Photo-review PiP and video-review loading fixes are in final validation on `feat/apizza-video`; PR #3 is open pending a new commit and fresh UX and Developer review. Cshepley gives final merge approval.

**Repository:** https://github.com/cshepley/Apizza (public; external PRs are not currently accepted)

**Plugin:** `cshepley.apizza`

**Implementation PR:** https://github.com/cshepley/Apizza/pull/3

**Canvas:** `01a2ca0d-4f6b-74ff-bd35-184c6a6b9954`

**Whiteboard widget:** `01a2d292-0921-7145-834e-6412dd960299`

## 1. Scope and non-goals

- Deliberate webcam still capture and short video with audio through one **Open camera** composer button.
- One shared Camera modal with a compact three-icon footer and a contextual center action.
- Standard Pi Roam file-mention/chip and Files flow; never auto-send or auto-attach.
- Video review uses a temporary in-memory blob and a small local poster captured at Stop. No server route, upload, or server-side media storage is used before explicit Attach; the small server facet only contributes the page's local-media CSP permission.
- Webcam photos of screens, UI, diagrams, hardware, and whiteboards are allowed; no OS/window screen capture.
- No dictation, Hex, wake word, AI/vision conversion, Markdown generation, or other post-capture processing.
- No custom attacher, direct pushes to `main`/`master`, or server-side transcription pipeline.

## 2. Compact interaction

- Modal width is fluid up to 384 px with safe narrow-screen padding; the footer never wraps and has exactly three round icon buttons.
- Left: camera snapshot/retake. Center: red Start recording, black Stop recording, blue Attach check in review, or retry in recoverable errors. Right: trash discard/cancel.
- Icon-only controls have accessible names and tooltips. A small X close control is in the header; backdrop clicks do not close.
- Photo review keeps the live stream for retake and shows it as a small, non-interactive bottom-right PiP. The center blue check explicitly attaches; trash returns to live preview.
- Video review has a Stop-time poster and a visible paused first frame, with native-event preparation and a compact playback-error fallback. Audio starts only on Play and resets on ended. The center blue check explicitly attaches; left camera retakes and right trash discards.
- Requesting shows a spinner and one short Starting/Opening camera line with all three capture controls disabled. X cancels and late streams are stopped.
- Errors use a compact inline panel. Attach failure/oversize keeps the modal open with Download inside the panel; center retry is available where appropriate. No visible Dismiss or status controls appear below the footer inside the modal.
- Device selectors appear only in live preview and only when more than one labeled device exists.

## 3. Capture, privacy, and cleanup

- Initial preview and snapshots request video only. The first Record requests audio only and merges it into the existing video stream; microphone denial leaves snapshots usable.
- JPEG long edge is at most 1920 px at quality 0.9. Video uses MediaRecorder with codec probing, a 250 ms timeslice, a single-fire 30-second cap, and a two-second minimum.
- Snapshot review keeps the camera live for retake. Attach, Close, tab hide, unmount, or session change stops it; Discard photo returns to the same live preview.
- Video tracks stop when recording finishes. Retake/Discard video opens a fresh video-only preview. Recording trash also returns to live preview.
- Retry stops and clears old streams, recorders, timers, and URLs before requesting new media. Late permission/stream results never reopen the modal.
- Attachment uses the standard synthetic-drop path in session and start-screen composers. No custom `FileAttacherView` or attach-slot attacher.
- The single live region moves inside the modal while open and returns to the below slot on close. Its text is visually hidden inside the modal; timer and REC indicator are aria-hidden.
- Stop recorder, tracks, timers, and object URLs on attach, close, tab hide, unmount, session change, and cancellation. Clear the local poster on the same paths; late review errors cannot reopen an error panel after retake or close.

## 4. Validation status

- `npm run check` — passed.
- `npm test` — 7/7 passed.
- `npm run test:page` — 43/43 passed: 12 photo, 16 video, and 15 shared-modal regression tests. The narrow-width test measures the actual modal panel, not its backdrop.
- Regression coverage includes pending permission cancellation, late-stream cleanup, camera-icon controls, photo announcements/focus, non-interactive PiP layout and stream reuse, microphone privacy, distinct Retake/Discard, no early microphone request, audio-track reuse, error focus, Download keyboard access without footer status controls, delayed retake cancellation, Retry stream cleanup, hidden-tab error cleanup, error privacy behavior, photo-review disconnect handling, poster capture, reactive clip URLs, playback errors and late-error guards, 320px/384px overflow checks, and recording-trash-to-preview.
- Real Acer A640 compact snapshot and video+audio runs passed with tracks stopped.
- Real compact 30-second auto-stop fired at 30.044 seconds; Discard returned to live preview.
- Newly attached WebM opened in Pi Files at 1280×720, played, and decoded audio (`audioDuration` 2.94 seconds).
- Real local-blob review painted a first frame at 0.01 seconds while paused, played and paused with audio enabled, and reset to 0 on ended. A real 7-second photo-then-video run showed the Stop-time poster, and the playback-error Retry path restored review. Actual 320px/384px screenshots cover live device controls, photo PiP, video poster/review, and camera, microphone, short-clip, attach, and playback errors; the panel and footer had no horizontal overflow.
- Secret scan found no high-confidence secrets.

## 5. Remaining evidence before merge

- Fresh UX and Developer sign-offs on the same latest implementation commit; any new push voids prior sign-offs.
- Actual screen-reader check of the relocated live region and announcements, or Cshepley's written waiver.
- Physical additional webcam and real multi-camera/microphone selector testing; both available video nodes are the same Acer A640.
- Host-role and cross-user/two-person participant testing, deferred by Cshepley to around 10 a.m.; no timed reminder tool is available.
- Actual phone-app hiding verification and observed host signals.
- Complete screenshot set for every requested error state is recorded in the evidence file; screen-reader, physical-device, participant, and phone-app checks remain listed above.

## 6. Review and merge workflow

1. Work on `feat/apizza-video`; changes to `main`/`master` require a GitHub PR.
2. Both Seniors review the same latest commit. Because GitHub cannot approve a self-authored PR, sign-offs are posted as clearly labeled PR comments (`UX-SIGNOFF` / `DEV-SIGNOFF`), not GitHub approvals.
3. Any subsequent push voids both sign-offs until reconfirmed.
4. Cshepley gives final approval before merge. PR #3 remains **ON HOLD — do not merge** until then.
