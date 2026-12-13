/**
 * Third-party vendor renderers for the unified host SDK.
 *
 * When the site's provider is NOT "argus", the host SDK loads the vendor script
 * and renders its widget, resolving a token that the business backend verifies
 * through the captcha-server /v1/verify gateway (one endpoint for all vendors).
 *
 * Each renderer: given a public siteKey + a container element + callbacks,
 * renders the vendor widget and resolves a token on success.
 */
export interface VendorSpec {
  provider: string;
  scriptUrl?: string;
  siteKey?: string;
  options?: Record<string, unknown>;
}

export interface VendorCallbacks {
  onSuccess: (token: string) => void;
  onError: (message: string) => void;
}

type Loader = () => Promise<void>;
const scriptCache = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  let p = scriptCache.get(src);
  if (p) return p;
  p = new Promise<void>((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(s);
  });
  scriptCache.set(src, p);
  return p;
}

export interface VendorHandle {
  /** Resolve with a fresh token (renders/executes the widget). */
  execute(): Promise<string>;
  /** Reset for another attempt. */
  reset(): void;
  destroy(): void;
}

interface Renderer {
  load: Loader;
  render(el: HTMLElement, spec: VendorSpec, cb: VendorCallbacks): VendorHandle;
}

const renderers: Record<string, Renderer> = {
  // Cloudflare Turnstile — https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
  turnstile: {
    load: () => loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"),
    render(el, spec, cb) {
      const T = (window as unknown as { turnstile?: { render: (e: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void; remove: (id: string) => void } }).turnstile;
      if (!T) throw new Error("turnstile not loaded");
      const id = T.render(el, {
        sitekey: spec.siteKey,
        callback: (token: string) => cb.onSuccess(token),
        "error-callback": (e: string) => cb.onError(e || "turnstile error"),
        "expired-callback": () => cb.onError("expired"),
        ...spec.options,
      });
      return { execute: () => Promise.resolve(""), reset: () => T.reset(id), destroy: () => T.remove(id) };
    },
  },

  // Google reCAPTCHA v2 — https://developers.google.com/recaptcha/docs/display
  recaptcha: {
    load: () => loadScript("https://www.google.com/recaptcha/api.js?render=explicit"),
    render(el, spec, cb) {
      const g = (window as unknown as { grecaptcha?: { render: (e: HTMLElement, o: Record<string, unknown>) => number; reset: (id: number) => void } }).grecaptcha;
      if (!g) throw new Error("reCAPTCHA not loaded");
      const widgetId = g.render(el, {
        sitekey: spec.siteKey,
        callback: (token: string) => cb.onSuccess(token),
        "error-callback": () => cb.onError("recaptcha error"),
        "expired-callback": () => cb.onError("expired"),
        ...spec.options,
      });
      return { execute: () => Promise.resolve(""), reset: () => g.reset(widgetId), destroy: () => {} };
    },
  },
};

/** Register a custom vendor renderer (for Tencent/Aliyun/Douyin or any vendor). */
export function registerVendorRenderer(name: string, r: Renderer): void {
  renderers[name] = r;
}

export function hasVendorRenderer(name: string): boolean {
  return name in renderers;
}

/**
 * Render a third-party widget and return a handle. The token resolves through
 * onSuccess. For vendors whose SDK exposes a callback-based widget (Turnstile,
 * reCAPTCHA), `execute()` is a no-op; for imperative SDKs, override via a custom
 * renderer.
 */
export function renderVendorWidget(el: HTMLElement, spec: VendorSpec, cb: VendorCallbacks): Promise<VendorHandle> {
  const r = renderers[spec.provider];
  if (!r) return Promise.reject(new Error(`vendor '${spec.provider}' has no client renderer registered`));
  return r.load().then(() => r.render(el, spec, cb));
}
