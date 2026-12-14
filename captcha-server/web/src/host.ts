import {
  PROTOCOL_VERSION,
  isWidgetMessage,
  type HostInitMessage,
  type HostExecuteMessage,
  type WidgetMessage,
} from "./protocol.js";
import { renderVendorWidget, type VendorHandle } from "./vendor.js";

export interface ArgusOptions {
  sitekey: string;
  /** Argus service base URL, e.g. https://captcha.example.com */
  endpoint: string;
  cdata?: string;
  challenge?: "auto" | "pow" | "slider" | "image" | "behavior";
  theme?: "light" | "dark" | "auto";
  language?: "en" | "zh";
  /** Optional: run inside a backend-opened session (POST /v1/session). */
  sessionId?: string;
  /** Client token that authorizes completing the session. */
  clientToken?: string;
  /** Path of the widget page on the service. */
  widgetPath?: string;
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

type Pending = { resolve: (t: SuccessResult) => void; reject: (e: ErrorResult) => void };

export class ArgusCaptcha {
  private opts: Required<Pick<ArgusOptions, "widgetPath">> & ArgusOptions;
  private iframe: HTMLIFrameElement | null = null;
  private container: HTMLElement | null = null;
  private ready = false;
  private pending: Pending | null = null;
  private origin: string;
  private messageHandler: (ev: MessageEvent) => void;
  private lastToken: string | null = null;
  private vendorHandle: VendorHandle | null = null;
  private userClicked = false;

  constructor(options: ArgusOptions) {
    if (!options.sitekey) throw new Error("Argus: sitekey is required");
    if (!options.endpoint) throw new Error("Argus: endpoint is required");
    this.opts = { widgetPath: "/v1/widget/widget.html", ...options };
    this.origin = new URL(options.endpoint).origin;
    this.messageHandler = this.onMessage.bind(this);
    window.addEventListener("message", this.messageHandler);
  }

  /** The last successfully-issued token (null until a challenge passes). */
  getToken(): string | null {
    return this.lastToken;
  }

  /**
   * Headers to attach to a request so the business-backend middleware can verify.
   * Convenience for the header-token integration:
   *   fetch("/api/submit", { headers: cap.authHeaders() })
   */
  authHeaders(header = "X-Argus-Token"): Record<string, string> {
    return this.lastToken ? { [header]: this.lastToken } : {};
  }

  get widgetUrl(): string {
    const u = new URL(this.opts.widgetPath, this.opts.endpoint);
    u.searchParams.set("sitekey", this.opts.sitekey);
    u.searchParams.set("endpoint", this.opts.endpoint);
    if (this.opts.theme) u.searchParams.set("theme", this.opts.theme);
    if (this.opts.language) u.searchParams.set("lang", this.opts.language);
    if (this.opts.sessionId) u.searchParams.set("session", this.opts.sessionId);
    if (this.opts.clientToken) u.searchParams.set("ct", this.opts.clientToken);
    return u.toString();
  }

  /** Mount the widget. Resolves the site's provider first; renders our iframe
   * (self-hosted Argus) OR a third-party vendor widget. */
  mount(container: HTMLElement): void {
    if (this.iframe) this.destroy();
    this.container = container;
    // Query which provider backs this site, then render accordingly. Falls back to
    // the self-hosted Argus iframe if the provider endpoint is unavailable.
    void this.resolveProvider(container);
  }

  private async resolveProvider(container: HTMLElement): Promise<void> {
    try {
      const res = await fetch(new URL(`/v1/providers/${encodeURIComponent(this.opts.sitekey)}`, this.opts.endpoint));
      const spec = (await res.json()) as {
        provider: string;
        selfHosted: boolean;
        scriptUrl?: string;
        siteKey?: string;
        options?: Record<string, unknown>;
      };
      if (!spec.selfHosted && spec.provider && spec.provider !== "argus") {
        // Third-party vendor widget.
        this.vendorHandle = await renderVendorWidget(
          container,
          { provider: spec.provider, scriptUrl: spec.scriptUrl, siteKey: spec.siteKey, options: spec.options },
          {
            onSuccess: (token) => this.handleVendorToken(token, spec.provider),
            onError: (message) => this.opts.onError?.({ code: "VENDOR_ERROR", message }),
          },
        );
        return;
      }
    } catch {
      // fall through to self-hosted
    }
    this.mountIframe(container);
  }

  private handleVendorToken(token: string, challenge: string): void {
    this.lastToken = token;
    const result: SuccessResult = { token, expiresAt: Date.now() / 1000 + 300, challenge, risk: 0 };
    this.opts.onSuccess?.(result);
    this.pending?.resolve(result);
    this.pending = null;
  }

  /**
   * Self-hosted mode: the HOST page renders the "I'm human" checkbox (lightweight,
   * no iframe until clicked). On click we lazily create the iframe (with hostui=1)
   * which runs the challenge and posts back the result.
   */
  private mountIframe(container: HTMLElement): void {
    container.replaceChildren();
    const box = document.createElement("button");
    box.type = "button";
    box.className = "argus-host-check";
    box.setAttribute("aria-label", "I'm human — start verification");
    box.innerHTML =
      '<span class="argus-host-box" aria-hidden="true"></span><span class="argus-host-label">I’m human</span><span class="argus-host-brand">Argus</span>';
    box.style.cssText =
      "display:flex;align-items:center;gap:10px;width:100%;min-height:56px;padding:10px 14px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;cursor:pointer;font:14px system-ui";
    const panel = document.createElement("div");
    panel.className = "argus-host-panel";
    panel.style.display = "none";
    container.append(box, panel);

    box.addEventListener("click", () => {
      this.userClicked = true;
      box.disabled = true;
      box.querySelector(".argus-host-box")!.classList.add("checking");
      panel.style.display = "block";
      // Create the challenge iframe lazily.
      const iframe = document.createElement("iframe");
      const u = new URL(this.widgetUrl);
      u.searchParams.set("hostui", "1");
      iframe.src = u.toString();
      iframe.title = "Argus human verification";
      iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
      iframe.setAttribute("allow", "clipboard-write");
      iframe.style.cssText = "width:100%;border:0;height:120px;transition:height .15s ease;";
      panel.replaceChildren(iframe);
      this.iframe = iframe;
      // Once the widget is ready, tell it to start (host already captured the click).
      if (this.ready) this.postExecute();
    });
  }

  /** Execute the challenge; resolves with a token on success.
   * If the host "I'm human" checkbox hasn't been clicked yet, this triggers it
   * (so `execute()` works programmatically as well as via user click). */
  execute(): Promise<SuccessResult> {
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      if (this.ready) {
        this.postExecute();
      } else if (!this.userClicked) {
        const box = this.container?.querySelector<HTMLButtonElement>(".argus-host-check");
        if (box && !box.disabled) box.click();
      }
      // For vendor widgets, the vendor widget triggers onSuccess (no-op here).
    });
  }

  reset(): void {
    this.vendorHandle?.reset();
    if (this.ready) this.postReset();
  }

  destroy(): void {
    window.removeEventListener("message", this.messageHandler);
    this.vendorHandle?.destroy();
    this.vendorHandle = null;
    if (this.iframe?.parentElement) this.iframe.parentElement.removeChild(this.iframe);
    this.iframe = null;
    this.ready = false;
    this.pending = null;
    this.userClicked = false;
  }

  private postInit(): void {
    const msg: HostInitMessage = {
      source: "argus-host",
      version: PROTOCOL_VERSION,
      type: "argus:init",
      payload: {
        sitekey: this.opts.sitekey,
        endpoint: this.opts.endpoint,
        cdata: this.opts.cdata,
        challenge: this.opts.challenge,
        theme: this.opts.theme,
        language: this.opts.language,
      },
    };
    this.iframe?.contentWindow?.postMessage(msg, this.origin);
  }

  private postExecute(): void {
    const msg: HostExecuteMessage = { source: "argus-host", version: PROTOCOL_VERSION, type: "argus:execute" };
    this.iframe?.contentWindow?.postMessage(msg, this.origin);
  }

  private postReset(): void {
    const msg: HostExecuteMessage = { source: "argus-host", version: PROTOCOL_VERSION, type: "argus:reset" };
    this.iframe?.contentWindow?.postMessage(msg, this.origin);
  }

  private onMessage(ev: MessageEvent): void {
    // Only accept messages from the widget iframe and the known origin.
    if (ev.origin !== this.origin) return;
    if (this.iframe && ev.source !== this.iframe.contentWindow) return;
    if (!isWidgetMessage(ev.data)) return;
    const msg = ev.data as WidgetMessage;
    switch (msg.type) {
      case "argus:ready":
        this.ready = true;
        this.postInit();
        // Start when either execute() was called or the host checkbox was clicked.
        if (this.pending || this.userClicked) this.postExecute();
        break;
      case "argus:resize":
        if (this.iframe) this.iframe.style.height = `${Math.max(90, msg.payload.height)}px`;
        break;
      case "argus:result": {
        this.lastToken = msg.payload.token;
        this.opts.onSuccess?.(msg.payload);
        this.pending?.resolve(msg.payload);
        this.pending = null;
        break;
      }
      case "argus:error": {
        this.opts.onError?.(msg.payload);
        this.pending?.reject(msg.payload);
        this.pending = null;
        break;
      }
    }
  }
}

/** Register the <argus-captcha> custom element. */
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
      // Reflect any prefilled hidden input
      this.querySelector<HTMLInputElement>('input[name="argus-token"]')?.setAttribute("data-ready", "1");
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
