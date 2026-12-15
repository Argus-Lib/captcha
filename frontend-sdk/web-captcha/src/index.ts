// Inline styles: imported as a string (no separate CSS asset) and injected as a
// <style> tag the first time the SDK module is evaluated in a page.
import css from "./style.css?inline";

export {
  ArgusCaptcha,
  defineArgusElement,
  type ArgusOptions,
  type SuccessResult,
  type ErrorResult,
} from "./host.js";
export { ArgusClient, clientId, type TrailPoint } from "./client.js";

// Auto-register the <argus-captcha> custom element and expose a global when
// loaded via a plain <script> tag.
import { ArgusCaptcha, defineArgusElement } from "./host.js";
if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (!document.getElementById("argus-web-sdk-style")) {
    const style = document.createElement("style");
    style.id = "argus-web-sdk-style";
    style.textContent = css;
    document.head.appendChild(style);
  }
  defineArgusElement();
  (window as unknown as { ArgusCaptcha: typeof ArgusCaptcha }).ArgusCaptcha = ArgusCaptcha;
}
