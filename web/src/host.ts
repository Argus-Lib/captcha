import type { AnswerSuccess } from "./client.js";
import { type VendorHandle, renderVendorWidget } from "./vendor.js";
import { ArgusWidgetEngine } from "./widget.js";

export interface ArgusOptions {
  /** Argus sitekey. */
  sitekey: string;
  /** Argus API base URL, e.g. https://captcha.example.com (pure-API server). */
  endpoint: string;
  cdata?: string;
  challenge?: "auto" | "pow" | "slider" | "image" | "behavior";
  theme?: "light" | "dark" | "auto";
  language?: "en" | "zh";
  /** Optional: run inside a backend-opened session (POST /v1/session). */
  sessionId?: string;
  /** Client token that authorizes completing the session. */
  clientToken?: string;
  /** Explicit embedding-site origin (overrides document.referrer) for allowedOrigins. */
  embedOrigin?: string;
  onSuccess?: (r: SuccessResult) => void;
  onError?: (e: ErrorResult) => void;
  onExpire?: () => void;
}

export interface SuccessResult {
  token: string;
  expiresAt: number;
  challenge: string;
  risk: number;
}

export interface ErrorResult {
  code: string;
  message: string;
}

/**
 * Renders a CAPTCHA inline in the host page — no iframe, no separate widget
 * page. The challenge UI is drawn directly into the container you give it.
 */
export class ArgusCaptcha {
  private engine: ArgusWidgetEngine | null = null;
  private container: HTMLElement | null = null;
  private lastToken: string | null = null;
  private vendorHandle: VendorHandle | null = null;
  private ready: Promise<void> = Promise.resolve();

  constructor(private opts: ArgusOptions) {
    if (!opts.sitekey) throw new Error("Argus: sitekey is required");
    if (!opts.endpoint) throw new Error("Argus: endpoint is required");
  }

  /** The last successfully-issued token (null until a challenge passes). */
  getToken(): string | null {
    return this.lastToken;
  }

  /** Headers to attach to a request so the business-backend middleware can verify. */
  authHeaders(header = "X-Argus-Token"): Record<string, string> {
    return this.lastToken ? { [header]: this.lastToken } : {};
  }

  /** Mount the widget inline into `container`. Resolves the provider first. */
  mount(container: HTMLElement): void {
    this.container = container;
    this.ready = this.resolveProvider(container);
  }

  private async resolveProvider(container: HTMLElement): Promise<void> {
    try {
      const res = await fetch(
        new URL(`/v1/providers/${encodeURIComponent(this.opts.sitekey)}`, this.opts.endpoint),
      );
      const spec = (await res.json()) as {
        provider: string;
        selfHosted: boolean;
        scriptUrl?: string;
        siteKey?: string;
        options?: Record<string, unknown>;
      };
      if (!spec.selfHosted && spec.provider && spec.provider !== "argus") {
        this.vendorHandle = await renderVendorWidget(
          container,
          {
            provider: spec.provider,
            scriptUrl: spec.scriptUrl,
            siteKey: spec.siteKey,
            options: spec.options,
          },
          {
            onSuccess: (token) => this.handleVendorToken(token, spec.provider),
            onError: (message) => this.opts.onError?.({ code: "VENDOR_ERROR", message }),
          },
        );
        return;
      }
    } catch {
      // fall through to inline Argus rendering
    }
    this.mountInline(container);
  }

  private handleVendorToken(token: string, challenge: string): void {
    this.lastToken = token;
    this.opts.onSuccess?.({ token, expiresAt: Date.now() / 1000 + 300, challenge, risk: 0 });
  }

  private mountInline(container: HTMLElement): void {
    this.engine = new ArgusWidgetEngine(
      {
        sitekey: this.opts.sitekey,
        endpoint: this.opts.endpoint,
        cdata: this.opts.cdata,
        challenge: this.opts.challenge,
        theme: this.opts.theme,
        lang: this.opts.language,
        sessionId: this.opts.sessionId,
        clientToken: this.opts.clientToken,
        embedOrigin: this.opts.embedOrigin,
      },
      container,
      {
        onSuccess: (res: AnswerSuccess) => {
          this.lastToken = res.token;
          this.opts.onSuccess?.(res);
        },
        onError: (e) => this.opts.onError?.(e),
      },
    );
    this.engine.mount();
  }

  /** Start verification programmatically (same as clicking the checkbox). */
  execute(): Promise<SuccessResult> {
    return new Promise<SuccessResult>((resolve, reject) => {
      const prevSuccess = this.opts.onSuccess;
      const prevError = this.opts.onError;
      this.opts.onSuccess = (r) => {
        prevSuccess?.(r);
        resolve(r);
      };
      this.opts.onError = (e) => {
        prevError?.(e);
        reject(e);
      };
      void this.ready.then(() => {
        this.vendorHandle?.execute();
        this.engine?.execute();
      });
    });
  }

  reset(): void {
    this.vendorHandle?.reset();
    this.engine?.reset();
  }

  destroy(): void {
    this.vendorHandle?.destroy();
    this.vendorHandle = null;
    this.engine?.destroy();
    this.engine = null;
    this.container?.replaceChildren();
    this.container = null;
  }
}

/** Register the <argus-captcha> custom element (renders inline). */
export function defineArgusElement(): void {
  if (typeof customElements === "undefined" || customElements.get("argus-captcha")) return;
  class ArgusElement extends HTMLElement {
    private captcha: ArgusCaptcha | null = null;
    static get observedAttributes() {
      return ["sitekey", "endpoint", "cdata", "challenge", "theme", "language"];
    }
    connectedCallback() {
      const sitekey = this.getAttribute("sitekey") ?? "";
      const endpoint = this.getAttribute("endpoint") ?? "";
      this.captcha = new ArgusCaptcha({
        sitekey,
        endpoint,
        cdata: this.getAttribute("cdata") ?? undefined,
        challenge: (this.getAttribute("challenge") as ArgusOptions["challenge"]) ?? "auto",
        theme: (this.getAttribute("theme") as ArgusOptions["theme"]) ?? "auto",
        language: (this.getAttribute("language") as ArgusOptions["language"]) ?? "en",
        onSuccess: (r) => this.dispatchEvent(new CustomEvent("success", { detail: r })),
        onError: (e) => this.dispatchEvent(new CustomEvent("error", { detail: e })),
      });
      this.captcha.mount(this);
    }
    disconnectedCallback() {
      this.captcha?.destroy();
    }
    execute(): Promise<SuccessResult> {
      if (!this.captcha) throw new Error("Argus: element not connected");
      return this.captcha.execute();
    }
  }
  customElements.define("argus-captcha", ArgusElement);
}
