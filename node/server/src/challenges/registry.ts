import {
  checkPow,
  defaultBehaviorScorer,
  decisionForScore,
  hardRejectTrail,
  extractTrailFeatures,
  normalizeTrail,
  randomBytesN,
  timingSafeEqualStr,
  type ChallengeTicket,
  type ChallengeType,
} from "@argus-lib/captcha-core";
import { renderSlider } from "../render/slider-scene.js";
import { renderGrid, renderText } from "../render/icon-grid-scene.js";
import type { SiteConfig } from "../types.js";

export interface InitContext {
  type: ChallengeType;
  variant?: "grid" | "text";
  sitekey: string;
  site: SiteConfig;
  seed: string;
  risk: number;
  now: number;
  ticketExp: number;
  powBits: number;
}

export interface InitResult {
  /** Secret answer stored inside the encrypted ticket. */
  ans: Record<string, unknown>;
  /** Public challenge parameters (never contains the answer). */
  payload: Record<string, unknown>;
  /** Public extra used to build asset URLs (server fills full URLs). */
  assetSeeds?: string[];
}

export interface AnswerInput {
  answer: Record<string, unknown>;
  trail?: Array<{ x: number; y: number; t: number }>;
  signals?: Record<string, unknown>;
  client?: { id?: string; ua?: string; dpr?: number };
}

export interface VerifyResult {
  ok: boolean;
  /** Risk score contribution (token `rs`). */
  risk: number;
  reason?: string;
  /** When behavior demands escalation. */
  escalate?: "pow" | "slider" | "image";
}

export interface ChallengeHandler {
  init(ctx: InitContext): InitResult;
  verify(ticket: ChallengeTicket, input: AnswerInput): VerifyResult;
}

// ---------- PoW ----------

function powInit(ctx: InitContext): InitResult {
  const challenge = Buffer.from(randomBytesN(16)).toString("hex");
  const difficultyBits = Math.min(24, Math.max(12, ctx.powBits + Math.min(4, Math.floor(ctx.risk / 25))));
  return {
    ans: { challenge, difficultyBits },
    payload: { algorithm: "sha256", challenge, difficultyBits },
  };
}

function powVerify(ticket: ChallengeTicket, input: AnswerInput): VerifyResult {
  const challenge = String(ticket.ans.challenge ?? "");
  const difficultyBits = Number(ticket.ans.difficultyBits ?? 0);
  const nonce = Number((input.answer as { nonce?: unknown }).nonce);
  if (!Number.isInteger(nonce)) return { ok: false, risk: ticket.risk, reason: "bad_nonce" };
  if (!checkPow(challenge, difficultyBits, nonce)) {
    return { ok: false, risk: ticket.risk, reason: "pow_failed" };
  }
  return { ok: true, risk: Math.min(100, ticket.risk + 5) };
}

// ---------- Slider ----------

function sliderInit(ctx: InitContext): InitResult {
  const scene = renderSlider(ctx.seed);
  return {
    ans: { x: scene.gapX, tol: ctx.site.difficulty?.sliderTolerancePx ?? 6 },
    payload: {
      width: scene.width,
      height: scene.height,
      pieceSize: scene.pieceSize,
      pieceY: scene.pieceY,
      track: "horizontal",
    },
    assetSeeds: [ctx.seed, ctx.seed],
  };
}

function sliderVerify(ticket: ChallengeTicket, input: AnswerInput): VerifyResult {
  const ansX = Number(ticket.ans.x);
  const tol = Number(ticket.ans.tol ?? 6);
  const submitted = Number((input.answer as { x?: unknown }).x);
  if (!Number.isFinite(submitted)) return { ok: false, risk: ticket.risk, reason: "bad_offset" };

  const trail = normalizeTrail(input.trail);
  const features = extractTrailFeatures(trail);
  const hard = hardRejectTrail(features);
  if (hard.rejected) return { ok: false, risk: Math.min(100, ticket.risk + 40), reason: hard.reason, escalate: "pow" };

  if (Math.abs(submitted - ansX) > tol) {
    return { ok: false, risk: Math.min(100, ticket.risk + 10), reason: "offset_mismatch" };
  }
  // Even a correct offset must have a plausible trail.
  const scored = defaultBehaviorScorer.score({ trail, signals: input.signals as never });
  if (scored.hardRejected) return { ok: false, risk: Math.min(100, ticket.risk + 40), reason: "trail_rejected", escalate: "pow" };
  const risk = Math.max(0, Math.min(100, 100 - scored.score + ticket.risk));
  return { ok: true, risk };
}

// ---------- Image (grid / text) ----------

function imageInit(ctx: InitContext): InitResult {
  const variant = ctx.variant === "text" ? "text" : "grid";
  if (variant === "text") {
    const scene = renderText(ctx.seed);
    return {
      ans: { text: scene.text, width: scene.width },
      payload: { width: scene.width, height: scene.height, length: scene.length, charset: "alnum-upper", variant },
      assetSeeds: [ctx.seed],
    };
  }
  const targetCount = ctx.site.difficulty?.imageTargets ?? 3;
  const scene = renderGrid(ctx.seed, targetCount);
  return {
    ans: { cells: scene.targetCells, rows: scene.rows, cols: scene.cols, targetCount, width: scene.width },
    payload: {
      width: scene.width,
      height: scene.height,
      grid: { rows: scene.rows, cols: scene.cols },
      prompt: scene.prompt,
      targetCount,
      maxClicks: targetCount + 1,
      variant,
    },
    assetSeeds: [ctx.seed],
  };
}

function imageVerify(ticket: ChallengeTicket, input: AnswerInput): VerifyResult {
  const ans = ticket.ans as { text?: string; cells?: number[]; rows?: number; cols?: number; targetCount?: number; width?: number };
  const a = input.answer as { text?: unknown; clicks?: Array<{ x: number; y: number }> };

  if (ans.text) {
    const submitted = typeof a.text === "string" ? a.text.toUpperCase().trim() : "";
    if (!submitted) return { ok: false, risk: ticket.risk, reason: "empty_text" };
    if (!timingSafeEqualStr(submitted, ans.text)) {
      return { ok: false, risk: Math.min(100, ticket.risk + 10), reason: "text_mismatch" };
    }
    return { ok: true, risk: Math.min(100, ticket.risk + 5) };
  }

  // grid
  const cells = ans.cells ?? [];
  const rows = ans.rows ?? 4;
  const cols = ans.cols ?? 4;
  const targetCount = ans.targetCount ?? cells.length;
  const clicks = Array.isArray(a.clicks) ? a.clicks : [];
  const width = ans.width ?? 300;
  const cellW = width / cols;
  const cellH = width / rows;
  const clicked: number[] = [];
  for (const c of clicks) {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return { ok: false, risk: ticket.risk, reason: "bad_click" };
    const col = Math.floor(c.x / cellW);
    const row = Math.floor(c.y / cellH);
    if (row < 0 || row >= rows || col < 0 || col >= cols) return { ok: false, risk: ticket.risk, reason: "click_outside" };
    clicked.push(row * cols + col);
  }
  if (clicked.length > targetCount + 1) return { ok: false, risk: ticket.risk, reason: "too_many_clicks" };
  const targetSet = new Set(cells);
  let misses = 0;
  for (const idx of clicked) {
    if (!targetSet.has(idx)) misses++;
  }
  const hits = new Set(clicked.filter((i) => targetSet.has(i)));
  if (hits.size < targetCount || misses > 1) {
    return { ok: false, risk: Math.min(100, ticket.risk + 10), reason: "grid_mismatch" };
  }
  return { ok: true, risk: Math.min(100, ticket.risk + 5) };
}

// ---------- Behavior (invisible gate) ----------

function behaviorInit(ctx: InitContext): InitResult {
  // No answer to submit; the client sends trail/signals; init still issues a
  // minimal ticket so answer requests are bound to a jti.
  return {
    ans: { gate: true },
    payload: {
      minDurationMs: 600,
      minPointerMoves: 8,
      collect: ["pointer", "visibility", "focus", "timing"],
    },
  };
}

function behaviorVerify(ticket: ChallengeTicket, input: AnswerInput): VerifyResult {
  const scored = defaultBehaviorScorer.score({ trail: input.trail, signals: input.signals as never });
  const decision = decisionForScore(scored.score);
  if (scored.hardRejected) {
    return { ok: false, risk: 100, reason: scored.reasons[0], escalate: "slider" };
  }
  if (decision === "pass") {
    return { ok: true, risk: Math.max(0, Math.min(100, 100 - scored.score)) };
  }
  return {
    ok: false,
    risk: Math.max(0, Math.min(100, 100 - scored.score)),
    reason: `behavior_${scored.score}`,
    escalate: decision === "escalate_pow" ? "pow" : "slider",
  };
}

export const REGISTRY: Record<ChallengeType, ChallengeHandler> = {
  pow: { init: powInit, verify: powVerify },
  slider: { init: sliderInit, verify: sliderVerify },
  image: { init: imageInit, verify: imageVerify },
  behavior: { init: behaviorInit, verify: behaviorVerify },
};
