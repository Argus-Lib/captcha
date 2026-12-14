// Inline styles (injected into the host page by the bundler as a <style> tag).
import "./style.css";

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
if (typeof window !== "undefined") {
  defineArgusElement();
  (window as unknown as { ArgusCaptcha: typeof ArgusCaptcha }).ArgusCaptcha = ArgusCaptcha;
}
