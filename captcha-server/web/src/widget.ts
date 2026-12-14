import { ArgusClient, clientId, type AnswerResponse, type AnswerSuccess, type TrailPoint } from "./client.js";
import { SignalCollector, TrailSampler } from "./trail.js";
import { collectFingerprint } from "./fingerprint.js";
import { sealTelemetry } from "./telemetry.js";
import { PANES } from "./panes.js";
import { strings, detectLocale } from "./i18n.js";
import { PROTOCOL_VERSION, isHostMessage, type WidgetMessage } from "./protocol.js";

export interface WidgetConfig {
  sitekey: string;
  endpoint: string;
  cdata?: string;
  challenge?: string;
  theme?: string;
  lang?: string;
  /** Optional session id (backend opened via POST /v1/session). */
  sessionId?: string;
  /** Client token that authorizes completing the session. */
  clientToken?: string;
  /** Host page owns the "I'm human" checkbox; the widget starts on execute. */
  hostUI?: boolean;
}

export function getWidgetConfig(): WidgetConfig {
  const params = new URLSearchParams(location.search);
  return {
    sitekey: params.get("sitekey") ?? "",
    endpoint: params.get("endpoint") ?? location.origin,
    cdata: params.get("cdata") ?? undefined,
    challenge: params.get("challenge") ?? undefined,
    theme: params.get("theme") ?? "auto",
    lang: params.get("lang") ?? "en",
    sessionId: params.get("session") ?? undefined,
    clientToken: params.get("ct") ?? undefined,
    hostUI: params.get("hostui") === "1",
  };
}

interface ChallengeRef {
  type: string;
  ticket: string;
  payload: Record<string, unknown>;
}

export function startWidget(): void {
  const config = getWidgetConfig();
  applyTheme(config.theme ?? "auto");
  const root = document.getElementById("root") ?? document.body;
  const labels = strings(config.lang ?? detectLocale());
  const parentOrigin = (() => {
    try {
      return document.referrer ? new URL(document.referrer).origin : "*";
    } catch {
      return "*";
    }
  })();

  const client = new ArgusClient(config.endpoint);
  const cid = clientId();
  let hostConfig: WidgetConfig = config;
  let collector = new SignalCollector();

  // Delivery channel: iframe (postMessage) by default; native bridge when the
  // widget is embedded in an Android/iOS WKWebView (?embed=webview&bridge=...).
  const bridge = getNativeBridge();
  const report = (msg: WidgetMessage) => {
    if (bridge) {
      // Native bridges only care about flat result/error payloads.
      if (msg.type === "argus:result") {
        bridge.call(
          "onResult",
          JSON.stringify({ token: msg.payload.token, expiresAt: msg.payload.expiresAt, challenge: msg.payload.challenge, risk: msg.payload.risk }),
        );
      } else if (msg.type === "argus:error") {
        bridge.call("onError", JSON.stringify({ code: msg.payload.code, message: msg.payload.message }));
      }
      return;
    }
    window.parent?.postMessage(msg, parentOrigin);
  };
  const setHeight = () => {
    if (bridge) return; // native hosts size the WebView themselves
    const h = root.scrollHeight || root.getBoundingClientRect().height || 74;
    report({ source: "argus-widget", version: PROTOCOL_VERSION, type: "argus:resize", payload: { height: h } });
  };
  new ResizeObserver(setHeight).observe(root);

  const emitSuccess = (res: AnswerSuccess) => {
    collector.dispose();
    // In session mode, mark the session completed (the widget is same-origin with
    // the server, so it can call complete). Best-effort; the token itself is still
    // returned so a non-session backend can verify directly.
    if (config.sessionId && config.clientToken) {
      void client.completeSession(config.sessionId, config.clientToken, res.token).catch(() => {});
    }
    report({
      source: "argus-widget",
      version: PROTOCOL_VERSION,
      type: "argus:result",
      payload: { token: res.token, expiresAt: res.expiresAt, challenge: res.challenge, risk: res.risk },
    });
  };
  const emitError = (code: string, message: string) =>
    report({ source: "argus-widget", version: PROTOCOL_VERSION, type: "argus:error", payload: { code, message } });

  // ---------- UI primitives ----------

  type BoxState = "idle" | "checking" | "verified" | "error" | "challenge";

  const renderCheckbox = (state: BoxState, onClick: () => void, errMsg?: string) => {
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
        ? labels.checking
        : state === "verified"
          ? labels.verified
          : state === "error"
            ? (errMsg ?? labels.retry)
            : labels.human;
    const brand = document.createElement("span");
    brand.className = "argus-brand";
    brand.textContent = "Argus";
    wrap.append(box, label, brand);
    if (state === "idle" || state === "error") wrap.addEventListener("click", onClick);
    else wrap.disabled = true;
    root.replaceChildren(wrap);
    setHeight();
  };

  const showError = (code: string, message: string) => {
    const d = document.createElement("div");
    d.className = "argus-error";
    d.textContent = message || code;
    root.append(d);
    setHeight();
  };

  /** Render a visible challenge pane; handle success + escalation. */
  const runChallenge = async (challenge: ChallengeRef): Promise<void> => {
    const pane = PANES[challenge.type];
    if (!pane) {
      emitError("ARGUS_INTERNAL", `unknown challenge ${challenge.type}`);
      return;
    }
    await pane(root, {
      client,
      init: { sitekey: hostConfig.sitekey, endpoint: hostConfig.endpoint, cdata: hostConfig.cdata },
      challenge,
      signals: collector,
      cid,
      t: labels,
      onAnswer: async (res: AnswerResponse) => {
        if (res.ok) {
          renderCheckbox("verified", () => {});
          setTimeout(() => emitSuccess(res), 300);
          return;
        }
        const next = "next" in res ? res.next : undefined;
        if (next) {
          collector = new SignalCollector();
          await runChallenge({ type: next.type, ticket: next.ticket, payload: next.payload });
          return;
        }
        showError(res.error.code, res.error.message);
        emitError(res.error.code, res.error.message);
      },
    });
  };

  // ---------- The "I'm human" entry flow ----------

  const beginVerification = async () => {
    collector = new SignalCollector();
    renderCheckbox("checking", () => {});
    // Collect pointer activity while "checking" (mirrors mainstream widgets);
    // this trail doubles as the behavioral signal for the gate.
    const sampler = new TrailSampler();
    const rect = root.getBoundingClientRect();
    const onMove = (e: PointerEvent) => sampler.record(e.clientX, e.clientY, rect);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerdown", onMove);
    await new Promise((r) => setTimeout(r, 650));
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerdown", onMove);

    const init = await client.init({
      sitekey: hostConfig.sitekey,
      type: hostConfig.challenge ?? "auto",
      cdata: hostConfig.cdata,
      clientId: cid,
    });
    if (!init.ok) {
      renderCheckbox("error", beginVerification);
      emitError("ARGUS_INIT_FAILED", "could not start verification");
      return;
    }

    if (init.type === "behavior") {
      // Invisible gate: submit the collected trail/signals, encrypted.
      const trail: TrailPoint[] = sampler.points_();
      const signals = collector.collect();
      const tele = (init.payload as { telemetry?: { pub?: string } }).telemetry;
      let telemetry: string | undefined;
      if (tele?.pub) {
        try {
          telemetry = sealTelemetry(tele.pub, { trail, signals, fingerprint: collectFingerprint(), ts: Date.now() });
        } catch {
          telemetry = undefined;
        }
      }
      const res = await client.answer({
        sitekey: hostConfig.sitekey,
        type: "behavior",
        ticket: init.ticket,
        answer: {},
        telemetry,
        trail,
        signals: signals as unknown as Record<string, unknown>,
        client: { id: cid },
        cdata: hostConfig.cdata,
      });
      if (res.ok) {
        renderCheckbox("verified", () => {});
        setTimeout(() => emitSuccess(res), 350);
        return;
      }
      const next = "next" in res ? res.next : undefined;
      if (next) {
        collector = new SignalCollector();
        await runChallenge({ type: next.type, ticket: next.ticket, payload: next.payload });
        return;
      }
      renderCheckbox("error", beginVerification);
      emitError(res.error.code, res.error.message);
      return;
    }

    // Site disabled behavior (auto resolved elsewhere): render that challenge.
    await runChallenge({ type: init.type, ticket: init.ticket, payload: init.payload });
  };

  // ---------- Message bridge ----------

  const hostUI = config.hostUI === true;

  window.addEventListener("message", (ev: MessageEvent) => {
    if (parentOrigin !== "*" && ev.origin !== parentOrigin) return;
    if (!isHostMessage(ev.data)) return;
    const msg = ev.data;
    if (msg.type === "argus:init") {
      hostConfig = { ...hostConfig, ...msg.payload };
    } else if (msg.type === "argus:execute") {
      collector = new SignalCollector();
      if (hostUI) {
        // Host page owns the "I'm human" checkbox (already clicked); start now.
        void beginVerification();
      } else {
        // Show the "I'm human" checkbox; verification starts on click.
        renderCheckbox("idle", beginVerification);
      }
    } else if (msg.type === "argus:reset") {
      collector.dispose();
      collector = new SignalCollector();
      if (hostUI) {
        void beginVerification();
      } else {
        renderCheckbox("idle", beginVerification);
      }
    }
  });

  if (!hostUI) {
    // Render the checkbox inside the widget (standalone / embed mode).
    renderCheckbox("idle", beginVerification);
  }
  report({ source: "argus-widget", version: PROTOCOL_VERSION, type: "argus:ready", payload: { version: PROTOCOL_VERSION } });
  setHeight();
}

interface NativeBridge {
  call(method: "onResult" | "onError", payload: string): void;
}

/**
 * Detect a native WebView bridge injected by the Android/iOS SDK. The widget is
 * loaded with ?embed=webview&bridge=android|ios.
 */
function getNativeBridge(): NativeBridge | null {
  const params = new URLSearchParams(location.search);
  if (params.get("embed") !== "webview") return null;
  const which = params.get("bridge");
  const w = window as unknown as {
    ArgusBridge?: { onResult: (s: string) => void; onError: (s: string) => void };
    webkit?: { messageHandlers?: { argusBridge?: { postMessage: (m: unknown) => void } } };
  };
  if (which === "android" && w.ArgusBridge) {
    return {
      call: (m, p) => (m === "onResult" ? w.ArgusBridge?.onResult(p) : w.ArgusBridge?.onError(p)),
    };
  }
  const handler = w.webkit?.messageHandlers?.argusBridge;
  if (which === "ios" && handler) {
    return {
      call: (m, p) => {
        const body = JSON.parse(p) as Record<string, unknown>;
        handler.postMessage({ type: m === "onResult" ? "argus:result" : "argus:error", ...body });
      },
    };
  }
  return null;
}

function applyTheme(theme: string): void {
  const dark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
