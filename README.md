# Apizza

Webcam photo and short video capture for Pi Roam.

Repository: https://github.com/cshepley/Apizza

Apizza adds camera controls to the Pi Roam composer for still photos and short video with audio. Iteration 1 implements webcam photo capture and standard attachment; video capture is the next iteration. Captured files use the host's standard file mentions and are available to session participants through the Files UI.

## Mobile apps

Apizza hides its camera control and status in detected mobile app shells so the app's built-in Photos picker remains the capture path. The rule uses Pi Roam's public host-bridge registries plus narrow/coarse and installed-standalone signals. Browser tabs, including narrow desktop windows and mobile browser tabs, keep the control and normal permission errors.

A native desktop app with a coarse pointer or a narrow window is also hidden by the native-app phone-form rule. This is an accepted limitation for iteration 1; a platform/user-agent guard can be considered later if desktop-app touch users need capture.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a page of a real browser: it needs Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself).
