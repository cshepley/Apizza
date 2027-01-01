# Contributing to Apizza

Issues and pull requests are welcome.

## Report a bug or request a feature

Open an issue with the browser and version, the steps to reproduce, and the expected and actual behavior. Include a relevant console error when useful. Do not include credentials, tokens, private media, or personal screenshots.

## Propose a change

Fork the repository and open a pull request. Apizza captures must remain click-initiated and private, use the standard Pi Roam file-mention/Files flow, and never auto-send or auto-attach. Include tests and evidence for UI, privacy, and cleanup changes. Maintainers review all contributions before merging.

## Development

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

The page tests require Chrome or Chromium. Set `CHROMIUM_BIN` if your browser is not found automatically.
