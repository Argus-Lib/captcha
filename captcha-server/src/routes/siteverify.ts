import { verifyToken } from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";
import { ipAllowed } from "./helpers.js";

/**
 * POST /v1/siteverify — online token validation.
 *
 * Supports BOTH token models:
 *  - "signed" (HMAC): re-verified here (same logic the site could run offline);
 *    one-time enforcement only in central mode via jti.
 *  - "opaque" (`opt_...`): looked up in the store and CONSUMED on success —
 *    strictly single-use. This is the "call the service to check it exists" model.
 */
export function siteverifyRoutes(app: import("fastify").FastifyInstance, ctx: ArgusContext) {
  app.post("/v1/siteverify", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const secret = typeof body.secret === "string" ? body.secret : "";
    const response = typeof body.response === "string" ? body.response : "";
    if (!secret || !response) {
      return reply.code(400).send({ success: false, codes: ["ARGUS_INVALID_REQUEST"] });
    }

    // identify the site by matching the secret
    const siteEntry = Object.entries(ctx.opts.sites).find(([, s]) => s.secret === secret);
    if (!siteEntry) return reply.send({ success: false, codes: ["TOKEN_UNKNOWN_KID"] });
    const [sitekey, siteCfg] = siteEntry;
    // Per-site backend-API IP allow-list.
    if (!ipAllowed(req.ip, siteCfg.accessibleIps)) {
      return reply.code(403).send({ success: false, codes: ["ARGUS_IP_NOT_ALLOWED"] });
    }

    // ---- Opaque one-time token ----
    if (response.startsWith("opt_")) {
      const raw = await ctx.store.take(`argus:ot:${response}`); // consume-once, atomic
      if (raw === null) {
        return reply.send({ success: false, codes: ["TOKEN_INVALID_OR_USED"] });
      }
      let claims: { sk?: string; ch?: string; rs?: number; iat?: number; exp?: number; cd?: string };
      try {
        claims = JSON.parse(raw) as typeof claims;
      } catch {
        return reply.send({ success: false, codes: ["TOKEN_MALFORMED"] });
      }
      const now = Math.floor(Date.now() / 1000);
      if (typeof claims.exp === "number" && now > claims.exp) {
        return reply.send({ success: false, codes: ["TOKEN_EXPIRED"] });
      }
      if (typeof body.sitekey === "string" && claims.sk !== body.sitekey) {
        return reply.send({ success: false, codes: ["TOKEN_WRONG_SITEKEY"] });
      }
      if (typeof body.cdata === "string" && claims.cd !== body.cdata) {
        return reply.send({ success: false, codes: ["TOKEN_CDATA_MISMATCH"] });
      }
      return reply.send({
        success: true,
        challenge: claims.ch,
        risk: claims.rs,
        issuedAt: claims.iat,
        expiresAt: claims.exp,
      });
    }

    // ---- Signed HMAC token ----
    const options = {
      sitekey: typeof body.sitekey === "string" ? body.sitekey : sitekey,
      cdata: typeof body.cdata === "string" ? body.cdata : undefined,
      clientId: typeof body.clientId === "string" ? body.clientId : undefined,
      clientBindKey: ctx.keys.clientBindKey,
    };

    const result = verifyToken(response, secret, options);

    if (result.valid && ctx.mode === "c") {
      const now = Math.floor(Date.now() / 1000);
      const fresh = await ctx.store.consume(`argus:jti:${result.claims.jti}`, Math.max(1, result.claims.exp - now));
      if (!fresh) return reply.send({ success: false, codes: ["TOKEN_REPLAYED"] });
    }

    if (!result.valid) return reply.send({ success: false, codes: [result.code] });
    const c = result.claims;
    return reply.send({
      success: true,
      challenge: c.ch,
      risk: c.rs,
      issuedAt: c.iat,
      expiresAt: c.exp,
      jti: c.jti,
    });
  });
}
