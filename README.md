# Apizza

Webcam photo and short video capture for Pi Roam.

Repository: https://github.com/cshepley/Apizza

Apizza adds camera controls to the Pi Roam composer for still photos and short video with audio. Iteration 1 implements webcam photo capture and standard attachment; video capture is the next iteration. Captured files use the host's standard file mentions and are available to session participants through the Files UI.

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
