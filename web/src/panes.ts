import { ArgusClient, clientId, type TrailPoint, type AnswerResponse } from "./client.js";
import { SignalCollector, TrailSampler } from "./trail.js";

type Pane = (host: HTMLElement, ctx: PaneContext) => Promise<void>;

interface PaneContext {
  client: ArgusClient;
  init: { sitekey: string; endpoint: string; cdata?: string };
  challenge: { type: string; ticket: string; payload: Record<string, unknown> };
  signals: SignalCollector;
  cid: string;
  onAnswer: (r: AnswerResponse) => void | Promise<void>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

async function submit(
  ctx: PaneContext,
  answer: Record<string, unknown>,
  trail?: TrailPoint[],
): Promise<void> {
  const res = await ctx.client.answer({
    sitekey: ctx.init.sitekey,
    type: ctx.challenge.type,
    ticket: ctx.challenge.ticket,
    answer,
    trail,
    signals: ctx.signals.collect({ durationMs: trail && trail.length > 1 ? (trail[trail.length - 1] as TrailPoint).t : undefined }) as unknown as Record<string, unknown>,
    client: { id: ctx.cid, ua: navigator.userAgent, dpr: window.devicePixelRatio },
    cdata: ctx.init.cdata,
  });
  await ctx.onAnswer(res);
}

// ---------------- PoW pane ----------------

const powPane: Pane = async (host, ctx) => {
  const p = ctx.challenge.payload as { challenge: string; difficultyBits: number };
  host.replaceChildren(el("div", { class: "argus-row" }, `Verifying you are human… (difficulty ${p.difficultyBits})`));
  // Vite bundles the TS worker and rewrites this URL; base:"./" keeps it relative
  // so it resolves under the widget's served path (/v1/widget/assets/...).
  const worker = new Worker(new URL("./pow.worker.ts", import.meta.url), { type: "module" });
  const nonce = await new Promise<number>((resolve, reject) => {
    worker.onmessage = (ev: MessageEvent<{ ok: boolean; nonce?: number; error?: string }>) => {
      if (ev.data.ok && typeof ev.data.nonce === "number") resolve(ev.data.nonce);
      else reject(new Error(ev.data.error ?? "pow failed"));
    };
    worker.onerror = (e) => reject(e);
    worker.postMessage({ challenge: p.challenge, difficultyBits: p.difficultyBits });
  });
  worker.terminate();
  await submit(ctx, { nonce });
};

// ---------------- Slider pane ----------------

const sliderPane: Pane = async (host, ctx) => {
  const p = ctx.challenge.payload as { backgroundUrl: string; pieceUrl: string; width: number; height: number; pieceSize: number; pieceY: number };
  host.replaceChildren();
  const frame = el("div", { class: "argus-slider" });
  const bg = el("img", { src: p.backgroundUrl, width: String(p.width), height: String(p.height), draggable: "false", class: "argus-slider-bg" });
  const piece = el("img", { src: p.pieceUrl, width: String(p.pieceSize + 8), height: String(p.pieceSize + 8), draggable: "false", class: "argus-slider-piece" });
  const handle = el("div", { class: "argus-slider-handle" });
  const track = el("div", { class: "argus-slider-track" });
  frame.append(bg, piece, track);
  track.appendChild(handle);
  host.appendChild(frame);

  const sampler = new TrailSampler();
  let dragging = false;
  let startX = 0;
  let offset = 0;

  const onDown = (e: PointerEvent) => {
    dragging = true;
    startX = e.clientX;
    sampler.reset();
    sampler.start();
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const rect = bg.getBoundingClientRect();
    sampler.record(e.clientX, e.clientY, rect);
    offset = Math.max(0, Math.min(p.width - p.pieceSize, e.clientX - startX));
    piece.style.transform = `translateX(${offset}px)`;
    e.preventDefault();
  };
  const onUp = async (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    try {
      handle.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    // convert visual offset to the image's coordinate space (track vs image width)
    const rect = bg.getBoundingClientRect();
    const scale = p.width / rect.width;
    const answerX = Math.round(offset * scale);
    await submit(ctx, { x: answerX }, sampler.points_());
  };

  handle.addEventListener("pointerdown", onDown);
  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onUp);
  handle.addEventListener("pointercancel", onUp);
};

// ---------------- Image pane (grid / text) ----------------

const imagePane: Pane = async (host, ctx) => {
  const p = ctx.challenge.payload as {
    assetUrl: string;
    width: number;
    height: number;
    variant?: string;
    prompt?: string;
    grid?: { rows: number; cols: number };
    targetCount?: number;
    maxClicks?: number;
    length?: number;
  };
  host.replaceChildren();
  const wrap = el("div", { class: "argus-image" });
  if (p.prompt) wrap.appendChild(el("div", { class: "argus-prompt" }, p.prompt));
  const img = el("img", { src: p.assetUrl, width: String(p.width), height: String(p.height), draggable: "false", class: "argus-image-img" });
  wrap.appendChild(img);
  host.appendChild(wrap);

  if (p.variant === "text") {
    const input = el("input", { class: "argus-input", placeholder: "Enter the characters", maxlength: String(p.length ?? 5) });
    const btn = el("button", { class: "argus-btn", type: "button" }, "Verify");
    wrap.append(input, btn);
    const go = async () => {
      btn.disabled = true;
      await submit(ctx, { text: input.value });
      btn.disabled = false;
    };
    btn.addEventListener("click", go);
    input.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter") void go();
    });
    return;
  }

  // grid: submit once the user has made `targetCount` clicks (the expected
  // number). `maxClicks` is only a hard upper bound (a stray extra click is
  // still tolerated server-side, but we auto-submit at the expected count).
  const sampler = new TrailSampler();
  const targetCount = p.targetCount ?? 3;
  const maxClicks = p.maxClicks ?? targetCount + 1;
  const clicks: Array<{ x: number; y: number; t: number }> = [];
  const marks: HTMLElement[] = [];
  let pendingSubmit = false;

  const onImgClick = async (e: MouseEvent) => {
    if (pendingSubmit || clicks.length >= maxClicks) return;
    const rect = img.getBoundingClientRect();
    const scaleX = p.width / rect.width;
    const x = Math.round((e.clientX - rect.left) * scaleX);
    const y = Math.round((e.clientY - rect.top) * scaleX);
    sampler.record(e.clientX, e.clientY, rect);
    clicks.push({ x, y, t: Math.round(performance.now()) });
    const mark = el("div", { class: "argus-mark" });
    mark.style.left = `${e.clientX - rect.left}px`;
    mark.style.top = `${e.clientY - rect.top}px`;
    wrap.appendChild(mark);
    marks.push(mark);
    if (clicks.length >= targetCount) {
      pendingSubmit = true;
      await submit(ctx, { clicks }, sampler.points_());
    }
  };
  img.addEventListener("click", onImgClick);
};

// ---------------- Behavior pane ----------------

const behaviorPane: Pane = async (host, ctx) => {
  host.replaceChildren(el("div", { class: "argus-row" }, "Checking…"));
  // Give the human a short window to interact (hover, move).
  const sampler = new TrailSampler();
  const wrap = el("div", { class: "argus-behavior" });
  const prompt = el("div", { class: "argus-row" }, "Please move your cursor / tap to continue.");
  wrap.appendChild(prompt);
  host.replaceChildren(wrap);
  const rect = wrap.getBoundingClientRect();
  const onMove = (e: PointerEvent) => sampler.record(e.clientX, e.clientY, rect);
  wrap.addEventListener("pointermove", onMove);
  wrap.addEventListener("pointerdown", onMove);
  await new Promise((r) => setTimeout(r, 700));
  wrap.removeEventListener("pointermove", onMove);
  wrap.removeEventListener("pointerdown", onMove);
  await submit(ctx, {}, sampler.points_());
};

export const PANES: Record<string, Pane> = {
  pow: powPane,
  slider: sliderPane,
  image: imagePane,
  behavior: behaviorPane,
};
