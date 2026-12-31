# Apizza implementation plan

**Status:** Draft v1 for Senior Developer and Senior UX Designer agreement. Cshepley has not yet reviewed or approved this plan.  
**Repository:** `cshepley/Apizza` (private)  
**Plugin:** `cshepley.apizza`  
**Design artifacts:** Roam design document `01a2ca0d-4f52-74ff-bd35-1842c048d4ee`, UX specification `01a2ca0e-fe11-74ff-bd35-18b2cac00bae`, and canvas `01a2ca0d-4f6b-74ff-bd35-184c6a6b9954`.

## 1. Goals and non-goals

### v1 goals
- Add **click-to-speak** to the Pi Roam composer: record audio, transcribe it, and insert plain text at the caret. Never auto-send.
- Add **webcam still capture**: request video only, capture a JPEG, and attach it through the composer's normal file-attachment flow.
- Keep transcription local by default. Audio may go only to the Pi server and the local Hex transcription service; no cloud transcription without a separate explicit opt-in.
- Provide accessible states, persistent errors, keyboard operation, and translations in `messages.ts` (`en` and `de`).

### Explicit non-goals for v1
- No customizable wake word, background listening, wake-word settings placeholder, or microphone permission request on page load.
- No live partial transcripts and no partial insertion after a failed take.
- No automatic `[Dictated]` marker.
- No custom `FileAttacherView` and no direct pushes to `main` or `master`.

## 2. Team and decision rights

| Role | Agent / model | Responsibility |
| --- | --- | --- |
| Senior Developer | Main agent, Mistral-5-Nano / NemoChonk Nano (`mss1-nanochonk`, LAN) | Architecture, implementation review, security review, `DEV-SIGNOFF` |
| Developer | Muse Glimmer 1.5 (`m8-glimmer`, LAN) | Implementation proposals, tests, technical security review |
| Senior UX Designer | DeepSeek V4.1 Flash 1214 (Radius) | UX flows, accessibility, UX review, `UX-SIGNOFF` |
| Cshepley | Product owner | Final design review, product decisions, final approval to merge |

All implementation changes to `main` or `master` must go through a GitHub pull request. Reviews require both Seniors to approve the same latest commit. Any subsequent push voids both sign-offs until they are reconfirmed. Cshepley gives final approval before merge.

## 3. Agreed technical direction

### Composer controls
- Use **one combined `composerPart` controls component** rendering Camera and Dictate, in that order. One per-composer state machine makes mutual exclusion structural rather than dependent on shared external state.
- Use the composer **`below` slot for the single status/live region**. It supports polite status and assertive error announcements and a Dismiss action.
- There is exactly **one announcer: the below-slot live region**. Buttons may change `aria-label`, `aria-pressed`, and `aria-busy`, but must not create another live region. The recording timer is visual-only and `aria-hidden`.
- Native buttons, at least 44×44 CSS px hit areas, stable layout, and no single-key global shortcut that starts recording.

### Dictation pipeline
1. Request audio only with `getUserMedia({audio:true})` after a deliberate click.
2. Record with MediaRecorder as WebM/Opus chunks (1-second timeslice for transport). Do not attempt browser-side WAV conversion.
3. Append chunks to a bounded server-side upload store. The server assembles one temporary `.webm` file with mode `0600`.
4. Run `hex transcribe --json` on the Pi server using `execFile` with fixed arguments and no shell interpolation. Allow-list model and language settings.
5. Insert the completed transcript once at the remembered caret. Do not send, submit, synthesize Enter, or add a marker.

**v1 decisions:** use the Hex CLI, not the Hex local API `/dictations` or streams. There are no live partials. One assembly and one transcription call produce one final transcript. Any chunk, upload, or transcription failure cancels the take and inserts nothing. The server must verify that Hex is available to the Pi server's OS user and fail closed with a setup error if it is not.

### Webcam pipeline
1. Request video only with `getUserMedia({video:true, audio:false})` after a deliberate click.
2. Show a compact preview popover, with an inline fallback if needed. Include a visible “Camera is on while this preview is open” notice and Take photo/Cancel controls.
3. Stop every media track before encoding. Draw the frame to a canvas, cap the long edge at 1920 px, and encode JPEG quality 0.9 with a generated timestamp filename.
4. Attach through the standard composer path. The primary candidate is a synthetic drop into `[data-attach-drop]`; a page test must prove this works from the controls slot in both session and start-screen composers. Do not register a custom attacher that could displace the built-in Files attacher.
5. If attachment is unavailable, show “This conversation can't attach files.” and offer Download; never silently lose the image.

### Device sharing and cleanup
- Dictation and camera are mutually exclusive in each composer. The inactive control uses focusable `aria-disabled` with explanatory announcements.
- `navigator.locks` is a best-effort cross-tab guard only; single-tab exclusion is the guarantee.
- Stop tracks, clear `srcObject`, close audio contexts, and clear timers on stop, cancel, error, capture, preview close, tab hide, unmount, and session switch. An unmount discards the take and never inserts into another conversation.

## 4. UX and accessibility requirements

- States: idle, requesting permission, recording, transcribing, success, permission denied, device busy, no device, insecure context, no speech, server/Hex unavailable, and attachment failure.
- The composer remains editable during recording and transcription.
- Errors persist until Dismiss or retry; they are not tooltip-only and do not auto-hide.
- Use icon plus text, never color alone. Support keyboard-only operation, visible focus, reduced motion, and sufficient contrast.
- On transcript insertion, return focus to the caret only if focus is still on the Apizza control or inside the composer; otherwise do not steal focus.
- Escape cancels only an active Apizza capture/preview/transcription. It does nothing in idle and must not clear the draft or close unrelated UI.
- All user-facing strings live in `messages.ts` in English and German.

## 5. Implementation sequence

1. **Replace the counter scaffold in the first implementation PR.** The counter was only a starting point and its automated tests pass. Remove it rather than preserving test-only UI.
2. Add the seeded Pi-wide service kind and bounded server upload/transcription store. Audio is never stored as plugin state, logged, or committed.
3. Add the combined composer controls and below-slot status component.
4. Implement dictation and its server/page tests.
5. Implement camera capture and its attachment/page tests.
6. Add accessibility, lifecycle, security, and on-device validation evidence.

## 6. Testing and evidence required before implementation review

Automated checks must all pass on the same latest commit:
- `npm run check`
- `npm test`
- `npm run test:page`

Required page-test evidence:
- Camera attachment from the controls slot in both session and start-screen composers.
- No auto-send: no send call, synthetic Enter, or submit.
- Unmount during recording and during transcription cancels cleanly and inserts nothing.
- Mutual exclusion in both directions and accessible announcements.
- Single-Undo behavior: prove one `insert()` call is one edit step, or drop that criterion with a written waiver.
- Permission-denied, device-busy, focus/caret, and error-state coverage.

Required on-device evidence in the PR:
- Real microphone and camera run on MSS1-AI/Chrome, including Hex stopped and running where applicable.
- The webcam is attached on MSS1-AI. If Chrome exposes its audio input, play a short known phrase through the monitor speakers and use that as a local self-test source for dictation; keep the clip local and never commit it. Test the still-image path separately.
- Permission-denied and device-busy cases.
- Screenshots or a short GIF of every UX state.
- Keyboard-only walkthrough and a screen-reader check of the single below-slot announcer, unless Cshepley explicitly waives the screen-reader check.

Security review must confirm fixed-argv/no-shell Hex execution, `0600` temporary files deleted on every path, bounded uploads and timeouts, no audio persistence or logging, no bearer token in page/logs/PRs, and no unreviewed runtime dependencies or install scripts.

## 7. Pull-request and sign-off workflow

1. Create a feature branch and GitHub PR; never push directly to `main` or `master`.
2. PR description includes scope, test commands/results, device/browser matrix, screenshots/GIFs, known limitations, and a sign-off block.
3. Both Seniors review the same latest commit. Each provides a GitHub approval and a comment beginning `DEV-SIGNOFF` or `UX-SIGNOFF`.
4. Any new push voids both sign-offs until reconfirmed.
5. Cshepley reviews the design and gives final approval before merge.

## 8. Senior decisions recorded for this plan

- Combined single controls component: **accepted**.
- Hex CLI with no live partials: **accepted**.
- Partial transcript insertion: **removed from v1**.
- Single below-slot announcer: **accepted**.
- Wake-word UI/placeholder in v1: **none**.
- Automatic `[Dictated]` marker: **none** (Cshepley may override at final review).
- Five-minute recording cap: **accepted**.
- Single-Undo criterion: **conditional on page-test proof or written waiver**.

## 9. Remaining validation before Cshepley review

- Both Seniors explicitly confirm this plan on the same plan commit.
- Implementation PR evidence listed above is completed; it is not claimed by this design plan.
- Cshepley reviews the final design and decides whether to iterate or approve implementation.
