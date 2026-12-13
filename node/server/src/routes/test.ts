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
          return reply.send({ type: t, answer: { x: ans.x }, trail: humanTrail(), signals: humanSignals() });
        }
        if (t === "image" && ans.text) {
          return reply.send({ type: t, answer: { text: ans.text }, trail: humanTrail(), signals: humanSignals() });
        }
        if (t === "image") {
          // grid: convert target cells to click coordinates (center of each cell)
          const rows = Number(ans.rows);
          const cols = Number(ans.cols);
          const width = Number(ans.width);
          const cellW = width / cols;
          const cellH = width / rows;
          const clicks = (ans.cells as number[]).map((idx) => {
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            return { x: c * cellW + cellW / 2, y: r * cellH + cellH / 2, t: 100 };
          });
          return reply.send({ type: t, answer: { clicks }, trail: humanTrail(), signals: humanSignals() });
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
  return Array.from({ length: 24 }, (_, i) => ({
    x: i * 5 + (i % 3),
    y: Math.round(15 * Math.sin(i / 2)) + 80,
    t: i * 45,
  }));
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
