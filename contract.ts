// Iteration 1 is web-only: the Camera control lives in the composer and attaches through the host's standard
// attachment path, so there is no server kind or stored state. This module only keeps the plugin's name maker
// available to other facets.

export { apizzaPlugin } from "./plugin.ts";
