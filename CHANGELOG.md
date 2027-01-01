## [Unreleased]

### Fixed

- Preserve the camera's raw orientation in saved photos and recordings; keep the selfie-style mirror only in the live preview.

## [0.1.0]

### Added

- Iteration 1: webcam photo capture and standard composer attachment.
- Hide the camera control only in detected mobile app shells; browser tabs remain available.
- Add short video with audio, a 30-second cap, review playback, and explicit attach/retake/discard controls.
- Use a compact three-icon modal with styled device controls, visible first-frame review, and concise inline errors; review uses a local blob with a Pi Roam CSP permission and no server-side media storage.
- Add a non-interactive live PiP during photo review and a Stop-time video poster with reactive loading and playback-error recovery.
