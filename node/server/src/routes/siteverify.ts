import { verifyToken } from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";

/** POST /v1/siteverify — HTTP wrapper around the same offline verifier. */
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
    const [sitekey] = siteEntry;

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
