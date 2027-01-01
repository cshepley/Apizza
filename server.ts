// Apizza keeps captured media in the page as a local blob. Pi Roam's page policy otherwise allows media only from
// its own download route; this contribution permits that local blob for the review player. It serves no route,
// stores no file, and runs no capture or attachment work on the server.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { apizzaPlugin } from "./plugin.ts";

const LOCAL_MEDIA_CSP: Readonly<Record<string, readonly string[]>> = { "media-src": ["blob:"] };

export default defineFacet((host) => {
	contribute(host, apizzaPlugin.id("local-media"), (self) => {
		self.contribute(Http, { csp: LOCAL_MEDIA_CSP });
	});
});
