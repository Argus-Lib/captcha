export { ArgusCaptcha, defineArgusElement, type ArgusOptions, type SuccessResult, type ErrorResult } from "./host.js";
export { ArgusClient, clientId, type TrailPoint } from "./client.js";
export { PROTOCOL_VERSION } from "./protocol.js";

// Auto-register the custom element when loaded via <script>.
import { defineArgusElement } from "./host.js";
if (typeof window !== "undefined") defineArgusElement();

// Expose a global for non-module script tags: window.ArgusCaptcha
import { ArgusCaptcha } from "./host.js";
if (typeof window !== "undefined") {
  (window as unknown as { ArgusCaptcha: typeof ArgusCaptcha }).ArgusCaptcha = ArgusCaptcha;
}
