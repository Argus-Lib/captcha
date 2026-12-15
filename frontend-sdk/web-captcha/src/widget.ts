import {
  type AnswerResponse,
  type AnswerSuccess,
  ArgusClient,
  type TrailPoint,
  clientId,
} from "./client.js";
import { collectFingerprint } from "./fingerprint.js";
import { detectLocale, strings } from "./i18n.js";
import { ARGUS_LOGO_SVG } from "./logo.js";
import { PANES } from "./panes.js";
import { sealTelemetry } from "./telemetry.js";
import { SignalCollector, TrailSampler } from "./trail.js";

/**
 * Widget engine. Renders the "I'm human" checkbox directly in the host-page
 * container; visible challenges (slider/image/pow) open in a centered modal
 * dialog over the page (no iframe, no postMessage). Results are delivered
 * through callbacks.
 */
export interface WidgetConfig {
  sitekey: string;
  endpoint: string;
  cdata?: string;
  challenge?: string;
  theme?: "light" | "dark" | "auto";
  lang?: string;
  /** Optional backend-opened session (POST /v1/session). */
  sessionId?: string;
  clientToken?: string;
  /** Explicit embedding-site origin (overrides document.referrer). */
  embedOrigin?: string;
}

export interface WidgetCallbacks {
  onSuccess: (res: AnswerSuccess) => void;
  onError: (err: { code: string; message: string }) => void;
  onReset?: () => void;
}

interface ChallengeRef {
  type: string;
  ticket: string;
  payload: Record<string, unknown>;
}

type BoxState = "idle" | "checking" | "verified" | "error";

/** Refresh glyph for the popup header (inline SVG, inherits currentColor). */
const ARGUS_REFRESH_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';

export class ArgusWidgetEngine {
  private client: ArgusClient;
  private cid: string;
  private labels: ReturnType<typeof strings>;
  private collector = new SignalCollector();
  private theme: string;
  /** Active modal dialog (visible challenges render here instead of inline). */
  private popup: HTMLElement | null = null;
  private popupBody: HTMLElement | null = null;
  private popupRefresh: HTMLButtonElement | null = null;
  /** Challenge type currently displayed in the popup (for the refresh button). */
  private currentType: string | null = null;
  /** Run generation — bumped on cancel/destroy to invalidate stale answers. */
  private session = 0;
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") this.cancelPopup();
  };

  constructor(
    private config: WidgetConfig,
    private root: HTMLElement,
    private cb: WidgetCallbacks,
  ) {
    this.client = new ArgusClient(config.endpoint);
    this.cid = clientId();
    this.labels = strings(config.lang ?? detectLocale());
    this.theme = config.theme ?? "auto";
    this.applyTheme();
  }

  private applyTheme(): void {
    const dark =
      this.theme === "dark" ||
      (this.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    this.root.dataset.theme = dark ? "dark" : "light";
  }

  /** Render the entry "I'm human" checkbox and begin on click. */
  mount(): void {
    this.renderCheckbox("idle", () => void this.begin());
  }

  /** Programmatic start (same as clicking the checkbox). */
  execute(): void {
    void this.begin();
  }

  private renderCheckbox(state: BoxState, onClick: () => void, errMsg?: string): void {
    const wrap = document.createElement("button");
    wrap.type = "button";
    wrap.className = `argus-checkbox argus-state-${state}`;
    wrap.setAttribute("aria-live", "polite");
    const box = document.createElement("span");
    box.className = "argus-box";
    if (state === "checking") box.innerHTML = '<span class="argus-spinner"></span>';
    else if (state === "verified") box.innerHTML = '<span class="argus-check">✓</span>';
    const label = document.createElement("span");
    label.className = "argus-label";
    label.textContent =
      state === "checking"
        ? this.labels.checking
        : state === "verified"
          ? this.labels.verified
          : state === "error"
            ? (errMsg ?? this.labels.retry)
            : this.labels.human;
    const brand = document.createElement("span");
    brand.className = "argus-brand";
    brand.innerHTML = ARGUS_LOGO_SVG;
    wrap.append(box, label, brand);
    if (state === "idle" || state === "error") wrap.addEventListener("click", onClick);
    else wrap.disabled = true;
    this.root.replaceChildren(wrap);
  }

  private showError(code: string, message: string): void {
    const d = document.createElement("div");
    d.className = "argus-error";
    d.textContent = message || code;
    this.root.append(d);
  }

  private succeed(res: AnswerSuccess): void {
    this.collector.dispose();
    this.closePopup();
    if (this.config.sessionId && this.config.clientToken) {
      void this.client
        .completeSession(this.config.sessionId, this.config.clientToken, res.token)
        .catch(() => {});
    }
    this.renderCheckbox("verified", () => {});
    this.cb.onSuccess(res);
  }

  /** Render a visible challenge pane; handle success + escalation. */
  private async runChallenge(challenge: ChallengeRef): Promise<void> {
    const pane = PANES[challenge.type];
    if (!pane) {
      this.cb.onError({ code: "ARGUS_INTERNAL", message: `unknown challenge ${challenge.type}` });
      return;
    }
    // Visible challenges open in a centered modal; the inline container keeps
    // only the "I'm human" checkbox (now in its "checking" state).
    const host = this.openPopup();
    if (!host) return;
    this.currentType = challenge.type;
    this.setRefreshVisible(challenge.type === "slider" || challenge.type === "image");
    const run = this.session;
    await pane(host, {
      client: this.client,
      init: {
        sitekey: this.config.sitekey,
        endpoint: this.config.endpoint,
        cdata: this.config.cdata,
      },
      challenge,
      signals: this.collector,
      cid: this.cid,
      t: this.labels,
      onAnswer: async (res: AnswerResponse) => {
        if (run !== this.session) return; // cancelled / superseded
        if (res.ok) {
          setTimeout(() => {
            if (run === this.session) this.succeed(res);
          }, 300);
          return;
        }
        const next = "next" in res ? res.next : undefined;
        if (next) {
          this.collector = new SignalCollector();
          await this.runChallenge({ type: next.type, ticket: next.ticket, payload: next.payload });
          return;
        }
        this.showError(res.error.code, res.error.message);
        this.cb.onError({ code: res.error.code, message: res.error.message });
      },
    });
  }

  /** Request a fresh challenge of `type` (or the current type) into the modal. */
  private async refreshChallenge(type: string | null = this.currentType): Promise<void> {
    if (!type) return;
    const run = ++this.session;
    this.collector = new SignalCollector();
    if (this.popupBody) this.popupBody.replaceChildren();
    this.setRefreshVisible(false);
    const res = await this.client.init({
      sitekey: this.config.sitekey,
      type,
      variant: type === "image" ? "grid" : undefined,
      cdata: this.config.cdata,
      clientId: this.cid,
      embedOrigin: this.config.embedOrigin,
    });
    if (run !== this.session) return; // cancelled / re-refreshed while in flight
    if (!res.ok) {
      this.showError("ARGUS_INIT_FAILED", "could not refresh challenge");
      return;
    }
    await this.runChallenge({ type: res.type, ticket: res.ticket, payload: res.payload });
  }

  private setRefreshVisible(visible: boolean): void {
    if (this.popupRefresh) this.popupRefresh.hidden = !visible;
  }

  /** Open (or clear) the centered modal dialog that hosts visible challenges. */
  private openPopup(): HTMLElement | null {
    if (!this.popup) {
      const overlay = document.createElement("div");
      overlay.className = "argus-popup-overlay";
      overlay.setAttribute("role", "presentation");
      overlay.addEventListener("pointerdown", (e) => {
        if (e.target === overlay) this.cancelPopup();
      });
      const dialog = document.createElement("div");
      dialog.className = "argus-popup";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.dataset.theme = this.root.dataset.theme ?? "light";

      const header = document.createElement("div");
      header.className = "argus-popup-header";
      const title = document.createElement("span");
      title.className = "argus-popup-title";
      title.textContent = "Argus";
      const actions = document.createElement("span");
      actions.className = "argus-popup-actions";
      const refresh = document.createElement("button");
      refresh.type = "button";
      refresh.className = "argus-popup-refresh";
      refresh.setAttribute("aria-label", this.labels.refresh);
      refresh.title = this.labels.refresh;
      refresh.innerHTML = ARGUS_REFRESH_ICON;
      refresh.hidden = true;
      refresh.addEventListener("click", () => void this.refreshChallenge());
      const close = document.createElement("button");
      close.type = "button";
      close.className = "argus-popup-close";
      close.setAttribute("aria-label", this.labels.close);
      close.title = this.labels.close;
      close.textContent = "×";
      close.addEventListener("click", () => this.cancelPopup());
      actions.append(refresh, close);
      header.append(title, actions);

      const body = document.createElement("div");
      body.className = "argus-popup-body";

      dialog.append(header, body);
      overlay.append(dialog);
      document.body.append(overlay);
      document.addEventListener("keydown", this.onKey);
      this.popup = overlay;
      this.popupBody = body;
      this.popupRefresh = refresh;
    }
    if (this.popupBody) this.popupBody.replaceChildren();
    return this.popupBody;
  }

  private closePopup(): void {
    document.removeEventListener("keydown", this.onKey);
    this.popup?.remove();
    this.popup = null;
    this.popupBody = null;
    this.popupRefresh = null;
    this.currentType = null;
  }

  /** User dismissed the modal: abort the run and return to the idle checkbox. */
  private cancelPopup(): void {
    this.session++;
    this.closePopup();
    this.collector.dispose();
    this.collector = new SignalCollector();
    this.renderCheckbox("idle", () => void this.begin());
  }

  private async begin(): Promise<void> {
    const run = ++this.session;
    this.collector = new SignalCollector();
    this.renderCheckbox("checking", () => {});
    // Collect pointer activity while "checking"; doubles as the behavior signal.
    const sampler = new TrailSampler();
    const rect = this.root.getBoundingClientRect();
    const onMove = (e: PointerEvent) => sampler.record(e.clientX, e.clientY, rect);
    this.root.addEventListener("pointermove", onMove);
    this.root.addEventListener("pointerdown", onMove);
    await new Promise((r) => setTimeout(r, 650));
    this.root.removeEventListener("pointermove", onMove);
    this.root.removeEventListener("pointerdown", onMove);

    const init = await this.client.init({
      sitekey: this.config.sitekey,
      type: this.config.challenge ?? "auto",
      cdata: this.config.cdata,
      clientId: this.cid,
      embedOrigin: this.config.embedOrigin,
    });
    if (!init.ok) {
      if (run !== this.session) return;
      this.renderCheckbox("error", () => void this.begin());
      this.cb.onError({ code: "ARGUS_INIT_FAILED", message: "could not start verification" });
      return;
    }
    if (run !== this.session) return; // cancelled while the init was in flight

    if (init.type === "behavior") {
      // Invisible gate: submit the collected trail/signals, encrypted.
      const trail: TrailPoint[] = sampler.points_();
      const signals = this.collector.collect();
      const tele = (init.payload as { telemetry?: { pub?: string } }).telemetry;
      let telemetry: string | undefined;
      if (tele?.pub) {
        try {
          telemetry = sealTelemetry(tele.pub, {
            trail,
            signals,
            fingerprint: collectFingerprint(),
            ts: Date.now(),
          });
        } catch {
          telemetry = undefined;
        }
      }
      const res = await this.client.answer({
        sitekey: this.config.sitekey,
        type: "behavior",
        ticket: init.ticket,
        answer: {},
        telemetry,
        trail,
        signals: signals as unknown as Record<string, unknown>,
        client: { id: this.cid },
        cdata: this.config.cdata,
      });
      if (run !== this.session) return;
      if (res.ok) {
        setTimeout(() => this.succeed(res), 350);
        return;
      }
      const next = "next" in res ? res.next : undefined;
      if (next) {
        this.collector = new SignalCollector();
        await this.runChallenge({ type: next.type, ticket: next.ticket, payload: next.payload });
        return;
      }
      this.renderCheckbox("error", () => void this.begin());
      this.cb.onError({ code: res.error.code, message: res.error.message });
      return;
    }

    await this.runChallenge({ type: init.type, ticket: init.ticket, payload: init.payload });
  }

  reset(): void {
    this.session++;
    this.closePopup();
    this.collector.dispose();
    this.collector = new SignalCollector();
    this.mount();
    this.cb.onReset?.();
  }

  destroy(): void {
    this.session++;
    this.closePopup();
    this.collector.dispose();
    this.root.replaceChildren();
  }
}
