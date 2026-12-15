import { ArgusClient, clientId, type TrailPoint, type AnswerResponse } from "./client.js";
import { SignalCollector, TrailSampler } from "./trail.js";
import { collectFingerprint } from "./fingerprint.js";
import { sealTelemetry } from "./telemetry.js";
import type { Strings } from "./i18n.js";
// Inlined worker (blob URL) — the SDK stays a single self-contained bundle with
// no /assets/... fetch relative to wherever the host page loads it from.
import PowWorker from "./pow.worker.ts?worker&inline";

type Pane = (host: HTMLElement, ctx: PaneContext) => Promise<void>;

export interface PaneContext {
  client: ArgusClient;
  init: { sitekey: string; endpoint: string; cdata?: string };
  challenge: { type: string; ticket: string; payload: Record<string, unknown> };
  signals: SignalCollector;
  cid: string;
  /** i18n strings for the active language. */
  t: Strings;
  onAnswer: (r: AnswerResponse) => void | Promise<void>;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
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
  const signals = ctx.signals.collect();
  const fingerprint = collectFingerprint();
  // Encrypt trail + signals + fingerprint into an opaque ECIES bundle, using the
  // per-challenge telemetry public key. Falls back to plaintext if the server
  // didn't hand one (legacy / test mode).
  const tele = (ctx.challenge.payload as { telemetry?: { pub?: string } }).telemetry;
  let telemetry: string | undefined;
  if (tele?.pub) {
    try {
      telemetry = sealTelemetry(tele.pub, { trail, signals, fingerprint, ts: Date.now() });
    } catch {
      telemetry = undefined;
    }
  }
  const res = await ctx.client.answer({
    sitekey: ctx.init.sitekey,
    type: ctx.challenge.type,
    ticket: ctx.challenge.ticket,
    answer,
    telemetry,
    trail,
    signals: signals as unknown as Record<string, unknown>,
    client: { id: ctx.cid },
    cdata: ctx.init.cdata,
  });
  await ctx.onAnswer(res);
}

// ---------------- PoW pane ----------------

const powPane: Pane = async (host, ctx) => {
  const p = ctx.challenge.payload as { challenge: string; difficultyBits: number };
  host.replaceChildren(
    el("div", { class: "argus-row" }, `${ctx.t.verifying} (${p.difficultyBits})`),
  );
  // The PoW worker is inlined into the SDK bundle (blob URL), so it works
  // wherever the host page imports index.js from — no sibling /assets file.
  const worker = new PowWorker();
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

// ---------------- Slider pane (free 2D jigsaw drag) ----------------

const sliderPane: Pane = async (host, ctx) => {
  const p = ctx.challenge.payload as {
    backgroundUrl: string;
    pieceUrl: string;
    width: number;
    height: number;
    pieceSize: number;
    piecePad: number;
    pieceDim: number;
    dwellMinMs: number;
  };
  host.replaceChildren();
  const frame = el("div", { class: "argus-slider" });
  const bg = el("img", {
    src: p.backgroundUrl,
    width: String(p.width),
    height: String(p.height),
    draggable: "false",
    class: "argus-slider-bg",
  });
  const piece = el("img", {
    src: p.pieceUrl,
    width: String(p.pieceDim),
    height: String(p.pieceDim),
    draggable: "false",
    class: "argus-slider-piece",
    "aria-label": ctx.t.ariaSlider,
    role: "slider",
    tabindex: "0",
  });
  const hint = el("div", { class: "argus-slider-hint" }, ctx.t.sliderHint);
  frame.append(bg, piece);
  host.append(frame, hint);

  const sampler = new TrailSampler();
  // Trail is recorded in PIECE BODY coordinates (left/top), the same space as
  // the server's answer (targetX/targetY) — NOT pointer screen coords, which are
  // offset by the grab point. Build the trail manually so position + dwell
  // checks see the piece's own coordinates.
  const trail: TrailPoint[] = [];
  let dragStartAt = 0;
  // Piece body position (the piece image includes piecePad around the body).
  // Start at the bottom-left; targetY is secret so we pick a fixed corner.
  let left = 8;
  let top = 8;
  let dragging = false;
  let startPageX = 0;
  let startPageY = 0;
  let startLeft = 0;
  let startTop = 0;

  const place = () => {
    // render the piece image so its BODY lands at (left,top): offset by -pad
    piece.style.left = `${left - p.piecePad}px`;
    piece.style.top = `${top - p.piecePad}px`;
  };
  place();
  top = p.height - p.pieceSize - 8;
  place();

  const record = () => {
    if (trail.length < 128)
      trail.push({
        x: Math.round(left),
        y: Math.round(top),
        t: Math.round(performance.now() - dragStartAt),
      });
  };

  const onDown = (e: PointerEvent) => {
    dragging = true;
    startPageX = e.clientX;
    startPageY = e.clientY;
    startLeft = left;
    startTop = top;
    dragStartAt = performance.now();
    trail.length = 0;
    record();
    piece.classList.add("dragging");
    piece.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const rect = bg.getBoundingClientRect();
    const scale = p.width / rect.width;
    const dx = (e.clientX - startPageX) * scale;
    const dy = (e.clientY - startPageY) * scale;
    const maxLeft = p.width - p.pieceSize;
    const maxTop = p.height - p.pieceSize;
    left = Math.max(0, Math.min(maxLeft, startLeft + dx));
    top = Math.max(0, Math.min(maxTop, startTop + dy));
    place();
    record();
    e.preventDefault();
  };
  const onUp = async (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    piece.classList.remove("dragging");
    try {
      piece.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    const finalX = Math.round(left);
    const finalY = Math.round(top);
    // Dwell: while the pointer rests, no pointermove fires, so append a short
    // stationary segment at the landing spot so the trail reflects the settle
    // the server's dwell check expects (piece already at target → samples are).
    if (p.dwellMinMs && trail.length > 0) {
      const lastT = trail[trail.length - 1]!.t;
      const n = 2;
      for (let i = 1; i <= n; i++) {
        trail.push({ x: finalX, y: finalY, t: Math.round(lastT + (p.dwellMinMs * i) / n) });
      }
    }
    await submit(ctx, { x: finalX, y: finalY }, trail);
  };

  piece.addEventListener("pointerdown", onDown);
  piece.addEventListener("pointermove", onMove);
  piece.addEventListener("pointerup", onUp);
  piece.addEventListener("pointercancel", onUp);

  // Keyboard accessibility: arrow keys nudge the piece; Enter/Space releases it.
  // A screen-reader / keyboard user can still align the piece to the gap.
  piece.addEventListener("keydown", (e: KeyboardEvent) => {
    if (!dragging) {
      dragging = true;
      dragStartAt = performance.now();
      trail.length = 0;
      record();
    }
    const step = e.shiftKey ? 10 : 3;
    const maxLeft = p.width - p.pieceSize;
    const maxTop = p.height - p.pieceSize;
    let moved = true;
    switch (e.key) {
      case "ArrowLeft":
        left = Math.max(0, left - step);
        break;
      case "ArrowRight":
        left = Math.min(maxLeft, left + step);
        break;
      case "ArrowUp":
        top = Math.max(0, top - step);
        break;
      case "ArrowDown":
        top = Math.min(maxTop, top + step);
        break;
      case "Enter":
      case " ":
        void onUp({ pointerId: 0 } as PointerEvent);
        break;
      default:
        moved = false;
    }
    if (moved) {
      e.preventDefault();
      place();
      record();
    }
  });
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
  // A tightly-sized, relatively-positioned stage holds ONLY the image + overlay,
  // so the click grid aligns pixel-perfectly with the image (the old code put
  // the overlay on the wide flex wrapper, which misplaced it off to the side).
  const stage = el("div", { class: "argus-image-stage" });
  stage.style.width = `${p.width}px`;
  stage.style.height = `${p.height}px`;
  const img = el("img", {
    src: p.assetUrl,
    width: String(p.width),
    height: String(p.height),
    draggable: "false",
    class: "argus-image-img",
  });
  stage.appendChild(img);
  wrap.appendChild(stage);
  host.appendChild(wrap);

  if (p.variant === "text") {
    const input = el("input", {
      class: "argus-input",
      placeholder: ctx.t.enterChars,
      "aria-label": ctx.t.enterChars,
      maxlength: String(p.length ?? 5),
    });
    const btn = el("button", { class: "argus-btn", type: "button" }, ctx.t.verify);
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

  // grid: click a CELL to toggle selection (whole cell highlighted), then press
  // Verify. Submitting explicit cell indices avoids pixel→cell rounding errors
  // at cell borders that plagued the old click-anywhere approach.
  const rows = p.grid?.rows ?? 4;
  const cols = p.grid?.cols ?? 4;
  const targetCount = p.targetCount ?? 3;
  const selected = new Set<number>();

  // overlay grid of cells on top of the image, inside the image-sized stage
  const gridLayer = el("div", { class: "argus-grid-layer" });
  gridLayer.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  gridLayer.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
  for (let i = 0; i < rows * cols; i++) {
    const cell = el("button", {
      class: "argus-grid-cell",
      type: "button",
      "aria-label": `cell ${i + 1}`,
    });
    cell.addEventListener("click", () => {
      if (selected.has(i)) selected.delete(i);
      else if (selected.size < targetCount + 1) selected.add(i);
      cell.classList.toggle("selected", selected.has(i));
      submitBtn.textContent = ctx.t.verifySelected(selected.size);
    });
    gridLayer.appendChild(cell);
  }
  stage.appendChild(gridLayer);

  const actions = el("div", { class: "argus-actions" });
  const submitBtn = el("button", { class: "argus-btn", type: "button" }, ctx.t.verifySelected(0));
  actions.appendChild(submitBtn);
  wrap.appendChild(actions);

  submitBtn.addEventListener("click", async () => {
    if (selected.size === 0) return;
    submitBtn.disabled = true;
    await submit(ctx, { cells: [...selected] });
    submitBtn.disabled = false;
  });
};

// ---------------- Behavior pane ----------------

const behaviorPane: Pane = async (host, ctx) => {
  host.replaceChildren(el("div", { class: "argus-row" }, "Checking…"));
  // Give the human a short window to interact (hover, move).
  const sampler = new TrailSampler();
  const wrap = el("div", { class: "argus-behavior" });
  const prompt = el("div", { class: "argus-row" }, ctx.t.moveToContinue);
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
