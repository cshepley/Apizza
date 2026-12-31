# Apizza implementation plan — webcam photo + short video

**Status:** Draft v5 for Senior Developer and Senior UX Designer agreement. Cshepley has not yet reviewed or approved this plan.

**Repository:** `cshepley/Apizza` (private)

**Plugin:** `cshepley.apizza`

**Revised UX specification:** `01a2ca1a-6615-74ff-bd35-19debd268bc6`

**Canvas:** `01a2ca0d-4f6b-74ff-bd35-184c6a6b9954`

## 1. Scope

### v1 goals
- Add **webcam still capture** to the Pi Roam composer: request video only, capture a JPEG, and attach it through the normal composer attachment flow.
- Add **short webcam video with audio**, up to **30 seconds**, using an explicit Start/Stop interaction. Attach the completed clip through the normal composer attachment flow.
- Support general development visual workflows, such as webcam photos of screens, UI, errors, diagrams, hardware, whiteboards, or other visual context (no OS/window screen capture), and short video bug demos, in the current project or session.
- Keep capture local and privacy-conscious. No capture or permission request occurs on page load, and nothing is sent automatically.
- Provide accessible states, persistent errors, keyboard operation, and translations in `messages.ts` (`en` and `de`).

### Explicit non-goals for v1
- **No speech-to-text or dictation.** Hex is already available as a separate tool; Apizza does not implement it.
- No wake word, background listening, wake-word settings placeholder, or microphone permission request on page load.
- No custom `FileAttacherView`, no direct pushes to `main` or `master`, and no server-side audio transcription pipeline.
- No automatic cookbook organization, recipe renaming, or file moving. Those happen afterward through the project/agent workflow.

### Additional use cases and workflows

The existing capture and host-attachment design covers the basic use cases. The following workflows make the cross-device, recipe, and file-access requirements explicit.

#### General development
- Capture webcam photos of screens, UI, errors, diagrams, hardware, whiteboards, or other visual context (no OS/window screen capture) in the current development session.
- Optionally record a short video with audio to demonstrate a bug or workflow.
- Attach the media to the composer so agents receive a file mention and people can open or download it through the normal Files UI.
- An agent may inspect the media with an appropriate vision/model tool and may copy, rename, or reference it in the repository or notes when authorized. Apizza does not perform those actions automatically.
- Test the general development workflow in a project/session, including photo attachment, agent/human access, and optional short-video capture.

#### Other devices with webcams
- Apizza runs in the browser on any device that can open Pi Roam with a webcam. The capture device does not need the plugin installed.
- Use a secure context (HTTPS or localhost) on every capture device. Camera and microphone permissions are per browser/origin and must be tested on each device.
- After permission, call `enumerateDevices()`. If multiple video inputs are available, show a labeled **Camera** select with the system/browser default initially selected; if only one is available, show a non-interactive **“Camera: <label or Browser default>”** line. Video mode provides the equivalent **Microphone** select or line. Focus order is Camera select → Microphone select (video) → primary action → Cancel. Switching devices stops old tracks before requesting the new stream, announces **“Camera changed to <label>.”** once, maps failures to existing copy, and hides selectors during recording/review. Handle unplugged devices with the disconnected-device copy below. See revised UX specification §9b.
- The uploaded file goes to the conversation's uploads folder on the **conversation's machine**, not necessarily the capture device. If those machines differ, the file mention retains its machine/path and the agent may need Work on that machine or a session-location change.
- Test camera and microphone permissions, codec support, and attachment on at least one additional webcam device/browser, not only MSS1-AI.

#### Recipe photos and a cookbook project (example)
- Workflow: create or open the cookbook project with its folder and machine, start a session in that project, capture recipe photos with Camera, review the attachment chips, and send a message asking the agent to add the photos to the cookbook.
- Multiple recipe photos may be attached to the same composer draft; each must receive its own file chip without replacing earlier attachments.
- After attachment, the agent can use the file mention and its coding tools to rename, copy, or organize the images in the project folder when authorized. Apizza itself does not rename or move files.
- People can open the attached pictures in the File pane, download them, and use the normal file chips in later messages.

#### Shared cookbook collaboration and Markdown conversion
- Cshepley and their wife can collaborate in the same cookbook project/session with appropriate sharing roles. Each person can capture and attach images from their own device; both can review the resulting file chips.
- After the images are attached, an agent can use a vision-capable model to convert recipe photos into Markdown and write the Markdown into the cookbook project folder when authorized. This is an agent workflow after capture, not an Apizza capture feature.
- MiniCPM-V 4.7 (`mss1-minicpm`) is available as a LAN chat model, but its image-input support is not yet verified. Confirm the model and API before selecting it; otherwise use another vision-capable model.
- People must review generated recipe Markdown for ingredients, steps, and accuracy. Do not automatically commit, publish, or send generated Markdown.
- Test two-person collaboration, cross-device attachments, agent vision conversion, Markdown file creation, and human/agent access.

#### Files for agents and people
- Use the host's standard file mention/chip for both agents and people; do not create a separate agent-only upload path.
- On the conversation's machine, agents can read an attached file through their coding tools when their Work permits. On another machine, the mention includes its machine/path and may require a session-location change or additional Work.
- People with session Read access can open the session's uploads; people with machine Use access can browse more of the machine. Access follows the existing Pi Roam roles rather than a new Apizza permission model.
- Test agent readability, human File pane/download access, cross-machine mentions, and insufficient-permission behavior.

## 2. Team and decision rights

| Role | Agent / model | Responsibility |
| --- | --- | --- |
| Senior Developer | Main agent, Mistral-5-Nano / NemoChonk Nano (`mss1-nanochonk`, LAN) | Architecture, implementation review, security review, `DEV-SIGNOFF` |
| Developer | Muse Glimmer 1.5 (`m8-glimmer`, LAN) | Implementation proposals, tests, technical security review |
| Senior UX Designer | DeepSeek V4.1 Flash 1214 (Radius) | UX flows, accessibility, UX review, `UX-SIGNOFF` |
| Cshepley | Product owner | Final design review, product decisions, final approval to merge |

All implementation changes to `main` or `master` must go through a GitHub pull request. Reviews require both Seniors to approve the same latest commit. Any subsequent push voids both sign-offs until they are reconfirmed. Design approval is recorded separately from implementation approval; Cshepley reviews the implementation PR and gives final approval before merge.

## 3. Agreed technical direction submitted for confirmation

### Composer controls and interaction
- Use **one combined `composerPart` controls component** rendering **Camera then Video**. One per-composer state machine makes mutual exclusion structural.
- Use an **explicit toggle**: Start recording, then Stop recording. Do **not** use click-and-hold or double-click as the primary interaction; they have poor keyboard, touch, motor, and screen-reader behavior. The same button must work with Enter/Space and single-tap touch.
- Use the composer **`below` slot for the single status/live region**. It supports polite status and assertive error announcements and a Dismiss action.
- There is exactly **one announcer: the below-slot live region**. Buttons may change state-dependent `aria-label` and `aria-busy`, but must not create another live region. Do **not** use `aria-pressed`. The recording timer and REC indicator are visual-only and `aria-hidden`.
- Native buttons, at least 44×44 CSS px hit areas, stable layout, and no single-key global shortcut that starts capture.
- Use a custom anchored card with `role="dialog"` and `aria-modal="false"`, plus manual focus confinement. Do not use the host Popover, which would inert the below-slot live region. A page test must prove the below-slot status remains exposed while the card is open. If focus confinement fails, use exactly one in-dialog announcer and unmount the below-slot region; never have two live regions at once.

### Still-image pipeline
1. Request **video only** with `getUserMedia({video:true, audio:false})` after a deliberate click. Do not request the microphone for a still image.
2. Show the anchored preview card named **“Take a photo”**. On open, focus moves to **Take photo**; Tab remains within Take photo/Cancel. The video is muted, `playsinline`, and not focusable.
3. Include **“Camera is on while this preview is open.”** Esc, Cancel, outside click, or tab hidden closes the preview and stops all tracks. Esc/Cancel/outside click returns focus to Camera.
4. Stop every media track before encoding. Draw the frame to a canvas, cap the long edge at 1920 px, and encode JPEG quality 0.9 with a generated timestamp filename.
5. Attach through the standard composer path. The primary candidate is a synthetic drop into `[data-attach-drop]`; a page test must prove this works from the controls slot in both session and start-screen composers. If it fails, do **not** register a custom `FileAttacherView` or attach-slot attacher without a further Senior Developer decision.
6. If attachment is unavailable, show **“This conversation can't attach files.”** and offer Download with UX-reviewed copy; never silently lose the image.

### Short-video pipeline
1. After a deliberate click, request **one video+audio stream** with `getUserMedia`. Use echo cancellation and noise suppression where supported. Do not request audio for the still-image flow.
2. Show the anchored card named **“Record a short video”** with **“Camera and microphone are on while this preview is open.”** Focus moves to **Start recording**; Tab remains within the card controls.
3. Record with MediaRecorder on the same stream, using a 250 ms timeslice. Probe codecs in this order: WebM VP9+Opus, WebM VP8+Opus, WebM, MP4 AVC+AAC, MP4. The filename extension follows the negotiated container (`.webm` or `.mp4`). If none is supported, show **“Video recording isn't supported in this browser”** while leaving still capture available.
4. Enforce the **30-second auto-stop** with `performance.now()` and a 250 ms interval plus a single-fire guard, so throttling cannot extend the cap. Call `recorder.stop()` and immediately stop the tracks; assemble the final blob in the recorder's `stop` handler after the final chunk flushes. Discard clips under **2 seconds** with the UX-approved too-short error; never attach them.
5. Proposed review step: after finishing, show a paused clip with a custom **Play preview/Pause preview** button (no autoplay and no native controls), then **Attach video**, **Retake**, and **Discard** in that tab order. Attach only after the user chooses Attach video. Cshepley may choose auto-attach after Stop instead; that product choice remains open for final design review.
6. Attach through the same standard path as stills, with page tests for both session and start-screen composers, including MIME acceptance. If attachment is unavailable, show **“This conversation can't attach files.”** and offer Download; never silently lose the clip. If the clip exceeds the host limit, show **“The video is too large to attach.”** with Download and Dismiss; keep the blob URL until Dismiss or the next capture.
7. Use generated filenames and a client-side 25 MB ceiling. At approximately 2.5 Mbps, a 30-second clip is about 9.6 MB, below the ceiling; enforce the actual blob size before attachment. Use 1280×720 at 30 fps as the ideal capture settings, subject to implementation tests.

### Device sharing, privacy, and cleanup
- Photo and video are mutually exclusive in each composer. The inactive control uses focusable `aria-disabled` with explanatory announcements.
- Streams exist only while preview/recording is active. Stop all video and audio tracks, clear `srcObject`, close any audio context, clear timers, and revoke object URLs on stop, cancel, error, capture, preview close, tab hide (`visibilitychange`), unmount, and session switch.
- Tab hidden during recording cancels and discards. Unmount or session switch discards and never attaches into another conversation.
- `navigator.locks` is a best-effort cross-tab guard only; single-tab exclusion is the guarantee.
- The file leaves the browser only through the host's normal attacher. No server kind, `exec`, temporary audio files, tokens, or new runtime dependencies are needed for this web-only design.

## 4. UX and accessibility requirements

The normative copy, labels, focus rules, and state matrix are revised UX specification `01a2ca1a-6615-74ff-bd35-19debd268bc6`. Once implemented, `messages.ts` (`en` and `de`) is the source of truth; deviations require UX approval.

Required labels include:
- Idle: **“Take a photo”** and **“Record a short video (up to 30 seconds)”**.
- Requesting permission: **“Cancel camera request”** and **“Cancel camera and microphone request”**.
- Recording: **“Stop recording”**, with the 30-second limit and 2-second minimum explained.
- Mutual exclusion: the exact photo/video preview announcements in the revised UX specification.
- Success copy tells the user to review before sending; nothing is sent automatically.
- The error table covers camera/microphone permission denial, device busy, no device, disconnected devices, insecure context, recorder failure, empty or too-short clips, attachment failure, upload failure, tab hidden, and unsupported browsers. Disconnected-device copy includes **“The camera was disconnected. Check your camera, then try again.”**, the microphone equivalent, and **“The camera was disconnected. Try again.”** during recording, with discard and no attachment.

Additional requirements:
- Errors persist until Dismiss or retry; they are not tooltip-only and do not auto-hide.
- Use icon plus text, never color alone. Support keyboard-only operation, visible focus, reduced motion, and sufficient contrast in light and dark themes.
- Dialogs use the revised UX specification's focus and Escape rules, including the anchored-card/live-region behavior above. Escape cancels only active Apizza UI; Escape in idle leaves the draft and unrelated UI untouched.
- All user-facing strings live in `messages.ts` in English and German; components contain no hard-coded user-facing text.

## 5. Implementation sequence

1. **Replace the counter scaffold in the first implementation PR.** The counter was only a starting point and its automated tests pass. Remove it rather than preserving test-only UI.
2. Add the combined Camera/Video composer controls and below-slot status component.
3. Implement still capture and its attachment/page tests.
4. Implement short video capture, review, and attachment tests.
5. Add accessibility, lifecycle, security, and on-device validation evidence.

## 6. Testing and evidence required before implementation review

Automated checks must all pass on the same latest commit:
- `npm run check`
- `npm test`
- `npm run test:page`

Required page-test evidence:
- Photo and video attachment from the controls slot in both session and start-screen composers, including MIME acceptance and live-region exposure while the anchored card is open.
- No auto-send for **both** photo attachment and video attachment: no send call, synthetic Enter, or submit.
- Video start/stop and 30-second auto-stop using fake timers; under-2-second discard and exact error copy.
- Review play/pause, Attach video, Retake, and Discard behavior, including the custom Play/Pause button and tab order.
- MIME probing, empty-blob error, 25 MB too-large error with Download, visibilitychange discard, and blob URL revocation.
- Unmount and session switch during preview, recording, and review: tracks stop and nothing attaches.
- Mutual exclusion in both directions and accessible announcements.
- Explicit focus assertions from revised UX specification §9a: open focus, Tab confinement, Esc/Cancel/outside/Attach/Discard focus return, review focus on Attach video, Play/Pause behavior, status exposed with the dialog open, and exactly one live region in the DOM. Include preview keyboard/focus/track cleanup.
- Permission-denied and device-busy coverage for camera and microphone.
- Codec-unsupported, empty-clip, attachment-failure, upload-failure, and disconnected-device states.
- Device selector/line accessible names, Tab order, switching stops old tracks, error paths, and selectors hidden during recording/review.
- Two sequential photo captures in one draft produce two chips without replacement; video then photo accumulates; removing one leaves the other; a later capture failure does not remove earlier chips.
- String audit: every key exists in `en` and `de`, with a quick German render check and no hard-coded component text.
- Accessibility observations recorded in the PR: light/dark contrast, reduced motion, 44×44 px targets, no layout shift, timer/REC indicator `aria-hidden`, and **“single announcer: below slot”** with the screen-reader result or Cshepley's written waiver.

### Required Apizza implementation-PR evidence
- Real webcam and microphone run on MSS1-AI/Chrome: still capture, a short clip with audio, full 30-second auto-stop, and review audio playback. Confirm the attached video opens and plays with audio in Chrome and that the chip shows the filename.
- Run at least one additional webcam device/browser: verify secure context, camera/microphone permissions, codec selection, and attachment.
- Test a cross-machine case where the capture device differs from the conversation machine: the file mention carries the conversation machine/path, the agent may need Work or a session-location change, and a person can open/download the file.
- Verify agent readability through coding tools, human File pane/download access, and insufficient-permission behavior using the existing host roles.
- Test multiple photos in one draft and the device selector/line behavior described above.
- The attached webcam may also pick up monitor audio. If Chrome exposes a suitable input, use a short known phrase at low monitor volume as a local self-test. Keep the clip local and never commit or attach it to the PR. Report this as a microphone-pickup self-test, not an accuracy benchmark.
- Permission-denied for camera and microphone through the real browser site-permissions UI, plus device-busy cases.
- Confirm the attached file opens in Pi Files.
- Test a general development workflow: capture a photo (or short bug-demo video) in a project/session, attach it, and verify agent/human access.
- Screenshots or a short GIF of every UX state.
- Keyboard-only walkthrough and a screen-reader check of the single below-slot announcer, unless Cshepley explicitly waives the screen-reader check.

Security review must confirm that capture is click-initiated, tracks are stopped on every exit path, no media is persisted or logged by the plugin, filenames are generated, no tokens or install scripts are introduced, and no unreviewed runtime dependencies are added.

### Conditional follow-up workflow validation
- Validate the shared cookbook workflow with both people: cross-device photo attachment, agent vision conversion to Markdown, Markdown file creation in the project, and human/agent access. This is conditional on a verified vision-capable model and participant availability and does not block Apizza implementation sign-off unless Cshepley explicitly makes it a product gate.
- No Apizza code, dependency, label, or copy may mention or require MiniCPM-V. Generated Markdown is never automatically committed, published, or sent.

## 7. Pull-request and sign-off workflow

1. Create a feature branch and GitHub PR; never push directly to `main` or `master`.
2. PR description includes scope, test commands/results, device/browser matrix, screenshots/GIFs, known limitations, and a sign-off block.
3. Both Seniors review the same latest commit. Each provides a GitHub approval and a comment beginning `DEV-SIGNOFF` or `UX-SIGNOFF`.
4. Any new push voids both sign-offs until reconfirmed.
5. Cshepley reviews the implementation PR and gives final approval to merge. Design approval is recorded separately in §9.

## 8. Decisions submitted for Senior agreement

- Webcam-only scope: still image plus video up to 30 seconds with audio; dictation/Hex/wake word removed.
- One combined Camera/Video controls component.
- Explicit Start/Stop toggle, not click-and-hold or double-click.
- Still capture requests video only; video capture requests one video+audio stream.
- Single below-slot announcer, with no `aria-pressed` and visual-only timer/REC indicator.
- Minimum clip length 2 seconds; 30-second auto-stop.
- Review step with Attach video/Retake/Discard is **recommended**; Cshepley may choose auto-attach after Stop at final design review.
- No automatic send or `[Dictated]` marker.
- Shared cookbook collaboration and agent-led image-to-Markdown conversion are included as follow-up workflows; the vision model must be verified before use.
- General development webcam photos of screens, UI, errors, diagrams, hardware, whiteboards, or other visual context (no OS/window screen capture), and short bug-demo videos, use the same capture and attachment workflows; cookbook use is an example, not a separate plugin mode.
- Device selection follows revised UX specification §9b, including labeled selectors or visible device lines, focus order, track cleanup, and disconnected-device handling.
- Two-person cookbook collaboration and agent-led image-to-Markdown conversion are conditional follow-up workflows, not Apizza implementation gates; the vision model must be verified before use.

## 9. Remaining validation before Cshepley review

- Both Seniors explicitly confirm this revised plan on the same plan commit.
- Superseded dictation-era statements in the shared design records are marked or removed so they cannot contradict this plan.
- Implementation PR evidence listed above is completed; it is not claimed by this design plan.
- Cshepley reviews the final design, including the video review-step choice, and decides whether to iterate or approve implementation.
