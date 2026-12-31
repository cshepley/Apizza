# Apizza

Voice dictation and webcam image capture for Pi Roam.

Repository: https://github.com/cshepley/Apizza

This repository starts with Pi Roam's plugin scaffold. Voice dictation and webcam capture are planned features; the included counter example is only a starting point.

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
