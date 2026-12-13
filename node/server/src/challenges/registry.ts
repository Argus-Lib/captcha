import {
  checkPow,
  defaultBehaviorScorer,
  decisionForScore,
  fingerprintRisk,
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
  fingerprint?: Record<string, unknown>;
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
  // Per-challenge dwell requirement (ms the piece must rest at the solution
  // before release). Bumps with risk. A human settles before letting go; a
  // scripted drag fires mouseup instantly.
  const dwellMinMs = 200 + Math.floor(Math.random() * 200) + Math.min(300, ctx.risk * 3);
  return {
    ans: { x: scene.targetX, y: scene.targetY, tol: ctx.site.difficulty?.sliderTolerancePx ?? 9, dwellMinMs },
    payload: {
      width: scene.width,
      height: scene.height,
      pieceSize: scene.pieceSize,
      piecePad: scene.piecePad,
      pieceDim: scene.pieceDim,
      dwellMinMs,
      track: "2d",
    },
    assetSeeds: [ctx.seed, ctx.seed],
  };
}

function sliderVerify(ticket: ChallengeTicket, input: AnswerInput): VerifyResult {
  const ansX = Number(ticket.ans.x);
  const ansY = Number(ticket.ans.y);
  const tol = Number(ticket.ans.tol ?? 9);
  const dwellMinMs = Number(ticket.ans.dwellMinMs ?? 0);
  const a = input.answer as { x?: unknown; y?: unknown };
  const subX = Number(a.x);
  const subY = Number(a.y);
  if (!Number.isFinite(subX) || !Number.isFinite(subY)) {
    return { ok: false, risk: ticket.risk, reason: "bad_offset" };
  }

  const trail = normalizeTrail(input.trail);
  const features = extractTrailFeatures(trail);
  const hard = hardRejectTrail(features);
  if (hard.rejected) return { ok: false, risk: Math.min(100, ticket.risk + 40), reason: hard.reason, escalate: "pow" };

  // 2D match: both x and y within tolerance.
  if (Math.abs(subX - ansX) > tol || Math.abs(subY - ansY) > tol) {
    return { ok: false, risk: Math.min(100, ticket.risk + 10), reason: "offset_mismatch" };
  }

  // Dwell: the trail must contain a point that rested near the target for at
  // least dwellMinMs before release (defeats instant teleport-and-drop scripts).
  if (dwellMinMs > 0 && trail.length > 1) {
    const last = trail[trail.length - 1] as { x: number; y: number; t: number };
    const dwellStart = last.t - dwellMinMs;
    const rested = trail.some(
      (p) => p.t <= dwellStart && Math.abs(p.x - ansX) <= tol && Math.abs(p.y - ansY) <= tol,
    );
    if (!rested) {
      return { ok: false, risk: Math.min(100, ticket.risk + 20), reason: "release_too_fast" };
    }
  }

  // Even a correct offset must have a plausible trail.
  const scored = defaultBehaviorScorer.score({ trail, signals: input.signals as never });
  if (scored.hardRejected) return { ok: false, risk: Math.min(100, ticket.risk + 40), reason: "trail_rejected", escalate: "pow" };
  // Device-fingerprint consistency (self-hosted, from encrypted telemetry).
  const fpRisk = fingerprintRisk(input.fingerprint);
  if (fpRisk.risk >= 50) {
    return { ok: false, risk: Math.min(100, ticket.risk + fpRisk.risk), reason: `fingerprint:${fpRisk.reasons.join(",")}`, escalate: "pow" };
  }
  const risk = Math.max(0, Math.min(100, 100 - scored.score + ticket.risk + Math.floor(fpRisk.risk / 2)));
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
  const t = ticket.ans as { text?: string; cells?: number[]; rows?: number; cols?: number; targetCount?: number; width?: number };
  // Text variant: constant-time compare.
  if (t.text) {
    const submitted = typeof (input.answer as { text?: unknown }).text === "string"
      ? ((input.answer as { text: string }).text).toUpperCase().trim()
      : "";
    if (!submitted) return { ok: false, risk: ticket.risk, reason: "empty_text" };
    if (!timingSafeEqualStr(submitted, t.text)) {
      return { ok: false, risk: Math.min(100, ticket.risk + 10), reason: "text_mismatch" };
    }
    return { ok: true, risk: Math.min(100, ticket.risk + 5) };
  }

  // grid: accept explicit cell indices (preferred — no pixel rounding) and the
  // legacy pixel clicks. The target cells never leave the server.
  const ans = t;
  const rows = ans.rows ?? 4;
  const cols = ans.cols ?? 4;
  const targetCount = ans.targetCount ?? ans.cells?.length ?? 3;
  const width = ans.width ?? 300;
  const cellW = width / cols;
  const cellH = width / rows;

  const picked: number[] = [];
  const rawCells = (input.answer as { cells?: unknown }).cells;
  const rawClicks = (input.answer as { clicks?: unknown }).clicks;
  if (Array.isArray(rawCells)) {
    for (const idx of rawCells) {
      if (!Number.isInteger(idx) || (idx as number) < 0 || (idx as number) >= rows * cols) {
        return { ok: false, risk: ticket.risk, reason: "bad_cell" };
      }
      picked.push(idx as number);
    }
  } else if (Array.isArray(rawClicks)) {
    for (const c of rawClicks as Array<{ x: number; y: number }>) {
      if (!Number.isFinite(c?.x) || !Number.isFinite(c?.y)) return { ok: false, risk: ticket.risk, reason: "bad_click" };
      const col = Math.floor(c.x / cellW);
      const row = Math.floor(c.y / cellH);
      if (row < 0 || row >= rows || col < 0 || col >= cols) return { ok: false, risk: ticket.risk, reason: "click_outside" };
      picked.push(row * cols + col);
    }
  } else {
    return { ok: false, risk: ticket.risk, reason: "bad_click" };
  }

  const targetSet = new Set(ans.cells ?? []);
  const pickedSet = new Set(picked);
  // Every target must be among the picked cells, and at most one non-target
  // (misclick tolerance). Extra picks beyond that fail.
  const hits = [...pickedSet].filter((i) => targetSet.has(i)).length;
  const misses = [...pickedSet].filter((i) => !targetSet.has(i)).length;
  if (hits < targetCount || misses > 1) {
    return { ok: false, risk: Math.min(100, ticket.risk + 10), reason: "grid_mismatch" };
  }
  return { ok: true, risk: Math.min(100, ticket.risk + 5) };
}

// ---------- Behavior (invisible gate) ----------

function behaviorInit(_ctx: InitContext): InitResult {
  // No answer to submit; the client sends trail/signals; init still issues a
  // minimal ticket so answer requests are bound to a jti.
  //
  // SECURITY: the payload is intentionally EMPTY. The scoring thresholds
  // (min duration / pointer counts / which signals are collected) are the core
  // of the invisible gate's defence; publishing them would let a script fabricate
  // a passing trail. The widget already knows what to collect; judging is
  // server-side. Leaking nothing keeps automation blind to the bar it must clear.
  return { ans: { gate: true }, payload: {} };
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
