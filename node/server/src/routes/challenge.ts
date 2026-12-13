import { ArgusError, openTicket, openTelemetry, type ChallengeTicket, type ChallengeType } from "@argus-lib/captcha-core";
import { REGISTRY } from "../challenges/registry.js";
import type { ArgusContext } from "../app.js";
import type { SiteConfig } from "../types.js";
import { buildChallenge, checkOrigin, getSite, mintToken, resolveAutoType } from "./helpers.js";

const CHALLENGE_TYPES: ChallengeType[] = ["pow", "slider", "image", "behavior"];

function safeServiceOrigin(publicUrl: string): string {
  try {
    return new URL(publicUrl).origin;
  } catch {
    return publicUrl;
  }
}

export function errBody(
  code: string,
  message: string,
  retryable = false,
  extra: Record<string, unknown> = {},
) {
  return { ok: false, error: { code, message, retryable, ...extra } };
}

export function sendError(reply: import("fastify").FastifyReply, e: unknown) {
  if (e instanceof ArgusError) {
    return reply.code(e.httpStatus).send(errBody(e.code, e.message, e.retryable));
  }
  reply.log.error({ err: e }, "argus internal error");
  return reply.code(500).send(errBody("ARGUS_INTERNAL", "internal error", true));
}

/** Try to open a ticket under each allowed type (AAD includes the type). */
function openTicketTyped(
  ctx: ArgusContext,
  site: SiteConfig,
  sitekey: string,
  token: string,
  typeHint: ChallengeType | undefined,
): ChallengeTicket {
  const order = typeHint ? [typeHint, ...site.challenges.filter((t) => t !== typeHint)] : site.challenges;
  for (const t of order) {
    try {
      return openTicket(ctx.keys.masterKey, token, sitekey, t);
    } catch {
      // try next
    }
  }
  throw new ArgusError("ARGUS_CHALLENGE_INVALID", 400, false, "ticket invalid, wrong site or wrong type");
}

export function challengeRoutes(app: import("fastify").FastifyInstance, ctx: ArgusContext) {
  const initLimit = ctx.opts.testMode ? 100_000 : 20;
  const answerLimit = ctx.opts.testMode ? 100_000 : 10;
  app.post(
    "/v1/challenge/init",
    { config: { rateLimit: { max: initLimit, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        const site = getSite(ctx, body.sitekey);
        const serviceOrigin = safeServiceOrigin(ctx.opts.publicUrl);
        checkOrigin(
          site,
          typeof body.embedOrigin === "string" ? body.embedOrigin : undefined,
          req.headers.origin,
          req.headers.referer,
          serviceOrigin,
        );
        const type = resolveAutoType(site, typeof body.type === "string" ? body.type : "auto");
        const variant = body.variant === "text" ? "text" : body.variant === "grid" ? "grid" : undefined;
        const risk = typeof body.riskHint === "number" ? Math.max(0, Math.min(100, body.riskHint)) : 0;
        const built = buildChallenge(ctx, site, body.sitekey as string, type, variant, risk);
        // The ticket travels in a response header, so integrators never handle it
        // in the body. A same-origin widget reads it via fetch Response.headers;
        // the SDK stores and echoes it on the answer request automatically.
        // Also exposed via `Access-Control-Expose-Headers` for cross-origin use.
        reply.header("X-Argus-Ticket", built.ticket);
        reply.header("X-Argus-Ticket-Expires", String(built.expiresAt));
        reply.header("Access-Control-Expose-Headers", "X-Argus-Ticket, X-Argus-Ticket-Expires");
        return reply.send({
          ok: true,
          type: built.type,
          expiresAt: built.expiresAt,
          mode: ctx.mode,
          payload: built.payload,
          requestId: req.id,
        });
      } catch (e) {
        return sendError(reply, e);
      }
    },
  );

  app.post(
    "/v1/challenge/answer",
    { config: { rateLimit: { max: answerLimit, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        const sitekey = body.sitekey as string;
        const site = getSite(ctx, sitekey);
        // Ticket comes from the X-Argus-Ticket header (set automatically by the
        // SDK); body.ticket is a backward-compat fallback for legacy/test clients.
        const ticketStr =
          (typeof req.headers["x-argus-ticket"] === "string" ? req.headers["x-argus-ticket"] : undefined) ??
          (typeof body.ticket === "string" ? body.ticket : undefined);
        if (typeof ticketStr !== "string" || !ticketStr) {
          throw new ArgusError("ARGUS_INVALID_REQUEST", 400, false, "ticket required");
        }
        const typeHint =
          typeof body.type === "string" && CHALLENGE_TYPES.includes(body.type as ChallengeType)
            ? (body.type as ChallengeType)
            : undefined;

        const ticket = openTicketTyped(ctx, site, sitekey, ticketStr, typeHint);
        const now = Math.floor(Date.now() / 1000);
        if (now > ticket.exp) {
          return reply.code(410).send(errBody("ARGUS_CHALLENGE_EXPIRED", "ticket expired", true));
        }

        // Per-IP failure cap, only for genuine wrong answers (not escalations).
        const ip = req.ip;
        const failKey = `argus:fail:${sitekey}:${ip}`;
        const failCap = ctx.opts.testMode ? 1_000_000 : 5;
        const failures = Number((await ctx.store.get(failKey)) ?? 0);
        if (failures >= failCap) {
          return reply.send(errBody("ARGUS_TOO_MANY_FAILURES", "too many failures", true));
        }

        // central mode: a ticket jti is single-use
        if (ctx.mode === "c" && !(await ctx.store.consume(`argus:ct:${ticket.jti}`, Math.max(1, ticket.exp - now)))) {
          throw new ArgusError("ARGUS_CHALLENGE_INVALID", 400, false, "ticket already used");
        }

        // Decrypt the encrypted telemetry bundle (ECIES) if present. The bundle
        // carries trail + signals + fingerprint. Falls back to plaintext
        // trail/signals for test mode / legacy clients.
        let trail = Array.isArray(body.trail)
          ? (body.trail as Array<{ x: number; y: number; t: number }>)
          : undefined;
        let signals = (body.signals ?? {}) as Record<string, unknown>;
        let fingerprint: Record<string, unknown> | undefined;
        if (typeof body.telemetry === "string" && ticket.tk) {
          try {
            const bundle = openTelemetry(ticket.tk, body.telemetry);
            if (Array.isArray(bundle.trail)) trail = bundle.trail;
            if (bundle.signals) signals = bundle.signals as Record<string, unknown>;
            if (bundle.fingerprint) fingerprint = bundle.fingerprint as Record<string, unknown>;
          } catch {
            throw new ArgusError("ARGUS_ANSWER_FORMAT", 400, false, "telemetry invalid");
          }
        }

        const result = REGISTRY[ticket.ch].verify(ticket, {
          answer: (body.answer ?? {}) as Record<string, unknown>,
          trail,
          signals,
          fingerprint,
          client: (body.client ?? {}) as { id?: string; ua?: string; dpr?: number },
        });

        if (!result.ok) {
          // Escalation (behavioral risk) is not a failure — it routes the client
          // to a harder challenge. Only a genuine wrong answer counts.
          if (result.escalate) {
            const next = buildChallenge(ctx, site, sitekey, result.escalate, undefined, result.risk);
            return reply.send({
              ok: false,
              error: { code: "ARGUS_RISK_TOO_HIGH", message: result.reason ?? "escalate", retryable: true },
              next: { type: next.type, ticket: next.ticket, payload: next.payload, expiresAt: next.expiresAt },
              requestId: req.id,
            });
          }
          await ctx.store.incr(failKey, 600);
          return reply.send(
            errBody("ARGUS_ANSWER_INCORRECT", result.reason ?? "incorrect", true, { attemptsLeft: 1 }),
          );
        }

        // Success resets the per-IP failure counter.
        await ctx.store.del(failKey);

        const cdata = typeof body.cdata === "string" ? body.cdata : undefined;
        const minted = await mintToken(ctx, site, sitekey, ticket.ch, result.risk, cdata);
        const clientId = (body.client as { id?: string } | undefined)?.id;
        if (ctx.mode === "c" && clientId) {
          await ctx.store.setRisk(clientId, result.risk, 3600);
        }
        return reply.send({
          ok: true,
          token: minted.token,
          expiresAt: minted.expiresAt,
          challenge: ticket.ch,
          risk: result.risk,
          requestId: req.id,
        });
      } catch (e) {
        return sendError(reply, e);
      }
    },
  );
}
