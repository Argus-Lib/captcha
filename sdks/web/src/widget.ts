import { ArgusClient, clientId, type AnswerResponse, type AnswerSuccess, type TrailPoint } from "./client.js";
import { SignalCollector } from "./trail.js";
import { PANES } from "./panes.js";
import { PROTOCOL_VERSION, isHostMessage, type WidgetMessage } from "./protocol.js";

export interface WidgetConfig {
  sitekey: string;
  endpoint: string;
  cdata?: string;
  challenge?: string;
  theme?: string;
  lang?: string;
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
  let solved = false;
  // eslint-disable-next-line no-multi-assign
  let signalCollector = new SignalCollector();

  const report = (msg: WidgetMessage) => {
    window.parent?.postMessage(msg, parentOrigin);
  };
  const setHeight = () => {
    const h = root.scrollHeight || root.getBoundingClientRect().height || 90;
    report({ source: "argus-widget", version: PROTOCOL_VERSION, type: "argus:resize", payload: { height: h } });
  };
  new ResizeObserver(setHeight).observe(root);

  const showError = (code: string, message: string) => {
    const d = document.createElement("div");
    d.className = "argus-error";
    d.textContent = message || code;
    root.replaceChildren(d);
  };

  const emitSuccess = (res: AnswerSuccess) => {
    solved = true;
    report({
      source: "argus-widget",
      version: PROTOCOL_VERSION,
      type: "argus:result",
      payload: { token: res.token, expiresAt: res.expiresAt, challenge: res.challenge, risk: res.risk },
    });
  };
  const emitError = (code: string, message: string) => {
    report({ source: "argus-widget", version: PROTOCOL_VERSION, type: "argus:error", payload: { code, message } });
  };

  /** Render one challenge; on escalation in the answer, render the next one. */
  const runChallenge = async (challenge: ChallengeRef): Promise<void> => {
    const pane = PANES[challenge.type];
    if (!pane) {
      showError("ARGUS_INTERNAL", `Unknown challenge ${challenge.type}`);
      emitError("ARGUS_INTERNAL", `unknown challenge ${challenge.type}`);
      return;
    }
    await pane(root, {
      client,
      init: { sitekey: hostConfig.sitekey, endpoint: hostConfig.endpoint, cdata: hostConfig.cdata },
      challenge,
      signals: signalCollector,
      cid,
      onAnswer: async (res: AnswerResponse) => {
        if (res.ok) {
          emitSuccess(res);
          return;
        }
        const next = "next" in res ? res.next : undefined;
        if (next) {
          // Escalation: collect fresh signals for the new challenge, then continue.
          signalCollector = new SignalCollector();
          await runChallenge({ type: next.type, ticket: next.ticket, payload: next.payload });
          return;
        }
        // Hard failure (wrong answer etc.) → surface error, let host retry via reset.
        showError(res.error.code, res.error.message);
        emitError(res.error.code, res.error.message);
      },
    });
  };

  const initAndRun = async () => {
    solveStarted();
    const init = await client.init({
      sitekey: hostConfig.sitekey,
      type: hostConfig.challenge ?? "auto",
      cdata: hostConfig.cdata,
      clientId: cid,
    });
    if (!init.ok) {
      showError("ARGUS_INIT_FAILED", "could not start verification");
      emitError("ARGUS_INIT_FAILED", "could not start verification");
      return;
    }
    await runChallenge({ type: init.type, ticket: init.ticket, payload: init.payload });
  };
  const solveStarted = () => {
    solved = false;
    signalCollector = new SignalCollector();
    root.replaceChildren();
  };

  window.addEventListener("message", (ev: MessageEvent) => {
    if (parentOrigin !== "*" && ev.origin !== parentOrigin) return;
    if (!isHostMessage(ev.data)) return;
    const msg = ev.data;
    if (msg.type === "argus:init") {
      hostConfig = { ...hostConfig, ...msg.payload };
    } else if (msg.type === "argus:execute") {
      void initAndRun();
    } else if (msg.type === "argus:reset") {
      solved = false;
      root.replaceChildren();
    }
  });

  report({ source: "argus-widget", version: PROTOCOL_VERSION, type: "argus:ready", payload: { version: PROTOCOL_VERSION } });
  setHeight();
  void solved;
}

function applyTheme(theme: string): void {
  const dark = theme === "dark" || (theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export type { TrailPoint };
