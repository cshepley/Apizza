// The Camera control lives in the composer and attaches through the host's standard attachment path. Capture,
// review, and attachment keep no server kind or stored state; server.ts only permits the local review blob in the
// page's media policy. This module keeps the plugin's name maker available to other facets.

export { apizzaPlugin } from "./plugin.ts";
