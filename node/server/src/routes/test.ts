import { openTicket, type ChallengeType } from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";
import { getSite } from "./helpers.js";

/**
 * TEST-ONLY convenience endpoints. Registered only when opts.testMode is true.
 * They let end-to-end tests obtain the correct answer without screen-scraping.
 * They NEVER reveal the answer to a normal client (testMode=false in prod).
 */
export function testRoutes(app: import("fastify").FastifyInstance, ctx: ArgusContext) {
  app.post("/__test/solve", async (req, reply) => {
    const body = (req.body ?? {}) as { sitekey?: string; ticket?: string; type?: string };
    const site = getSite(ctx, body.sitekey);
    const typeHint = body.type as ChallengeType | undefined;
    for (const t of typeHint ? [typeHint, ...site.challenges] : site.challenges) {
      try {
        const ticket = openTicket(ctx.keys.masterKey, body.ticket as string, body.sitekey as string, t);
        const ans = ticket.ans as Record<string, unknown>;
        // Build the answer payload the widget would submit.
        if (t === "pow") {
          const { solvePow } = await import("@argus-lib/captcha-core");
          const nonce = solvePow(String(ans.challenge), Number(ans.difficultyBits));
          return reply.send({ type: t, answer: { nonce }, trail: humanTrail(), signals: humanSignals() });
        }
        if (t === "slider") {
          const tx = Number(ans.x);
          const ty = Number(ans.y);
          const dwell = Number(ans.dwellMinMs ?? 0);
          return reply.send({ type: t, answer: { x: tx, y: ty }, trail: sliderTrail(tx, ty, dwell), signals: humanSignals() });
        }
        if (t === "image" && ans.text) {
          return reply.send({ type: t, answer: { text: ans.text }, trail: humanTrail(), signals: humanSignals() });
        }
        if (t === "image") {
          // grid: return the target cell indices (preferred) and pixel clicks.
          const rows = Number(ans.rows);
          const cols = Number(ans.cols);
          const width = Number(ans.width);
          const cellW = width / cols;
          const cellH = width / rows;
          const cellList = ans.cells as number[];
          const clicks = cellList.map((idx) => {
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            return { x: c * cellW + cellW / 2, y: r * cellH + cellH / 2, t: 100 };
          });
          return reply.send({ type: t, answer: { cells: cellList, clicks }, trail: humanTrail(), signals: humanSignals() });
        }
        if (t === "behavior") {
          return reply.send({ type: t, answer: {}, trail: humanTrail(), signals: humanSignals() });
        }
      } catch {
        // try next type
      }
    }
    return reply.code(400).send({ ok: false, error: { code: "ARGUS_CHALLENGE_INVALID" } });
  });
}

/** A trail that passes the behavioral gate (for tests only). */
export function humanTrail() {
  // Genuinely human-like: ease-in/out speed, vertical wobble, timing jitter —
  // passes the anti-automation hard rejects (not a smooth machine sine).
  return Array.from({ length: 24 }, (_, i) => {
    const f = i / 23;
    const ease = f * f * (3 - 2 * f);
    return {
      x: Math.round(140 * ease + Math.sin(i * 1.7) * 2),
      y: Math.round(60 * ease + Math.cos(i * 2.3) * 3),
      t: Math.round(i * 45 + Math.sin(i) * 12),
    };
  });
}

/**
 * A 2D drag trail that ends AT the target (tx,ty) and rests there for `dwell`
 * ms before release — satisfies the slider's position + dwell + gesture checks.
 */
export function sliderTrail(tx: number, ty: number, dwell: number) {
  const startX = 8;
  const startY = ty > 85 ? 8 : 120; // start away from the gap
  const steps = 20;
  const pts: { x: number; y: number; t: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const x = Math.round(startX + (tx - startX) * f + Math.sin(i) * 1.5);
    const y = Math.round(startY + (ty - startY) * f + Math.cos(i) * 1.5);
    pts.push({ x, y, t: i * 45 });
  }
  // Rest at the target to satisfy dwellMinMs.
  const lastT = pts[pts.length - 1]!.t;
  const restUntil = lastT + Math.max(60, dwell + 40);
  for (let t = lastT + 25; t <= restUntil; t += 30) pts.push({ x: tx, y: ty, t });
  return pts;
}

export function humanSignals() {
  return {
    visibilityChanges: 0,
    focusEvents: 2,
    keyEvents: 3,
    durationMs: 1035,
    firstInteractionMs: 800,
    pointerType: "mouse",
    devicePixelRatio: 2,
    touchSupport: false,
    ua: "Mozilla/5.0 (Macintosh) Desktop",
  };
}
