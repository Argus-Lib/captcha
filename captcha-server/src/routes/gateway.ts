import type { FastifyInstance } from "fastify";
import { verifyToken } from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";
import { getSite } from "./helpers.js";
import { getProvider, listProviders } from "../providers/index.js";

/**
 * Unified verification gateway.
 *
 * The business backend calls ONE endpoint regardless of provider:
 *
 *   POST /v1/verify
 *   { "sitekey": "ark_live_acme", "token": "<provider-token>", "secret": "<site secret>" }
 *   → { "success": true, "provider": "turnstile", "challenge"?, "risk"? }
 *
 * For provider "argus" it validates the native (signed/opaque) token. For a
 * third-party provider it proxies the token to that vendor's siteverify using the
 * site's configured credentials. `secret` authenticates the caller to the gateway
 * (any valid site secret); it is matched to a site — the token is then verified
 * against that site's provider config.
 */
export function verifyGatewayRoutes(app: FastifyInstance, ctx: ArgusContext) {
  // Which provider + public client config for a site (the SDK reads this to decide
  // whether to render the Argus widget or load a third-party script).
  app.get("/v1/providers/:sitekey", async (req, reply) => {
    const { sitekey } = req.params as { sitekey: string };
    const site = ctx.opts.sites[sitekey];
    if (!site || site.disabled) return reply.code(404).send({ ok: false, error: "unknown site" });
    const provider = site.provider ?? "argus";
    if (provider === "argus") {
      return reply.send({
        provider: "argus",
        selfHosted: true,
        widgetScript: `${ctx.opts.publicUrl}/v1/widget/index.js`,
        sitekey,
        challenges: site.challenges,
      });
    }
    const p = getProvider(provider);
    if (!p) return reply.code(404).send({ ok: false, error: `provider '${provider}' not available` });
    const spec = p.widget(site.providerConfig);
    return reply.send({
      provider: spec.provider,
      selfHosted: false,
      scriptUrl: spec.scriptUrl,
      siteKey: spec.siteKey, // public key for the vendor widget
      options: spec.options,
      sitekey,
    });
  });

  // Available provider names (diagnostics).
  app.get("/v1/providers", async () => ({ providers: ["argus", ...listProviders()] }));

  // Unified verify.
  app.post("/v1/verify", async (req, reply) => {
    const body = (req.body ?? {}) as { sitekey?: string; token?: string; secret?: string; remoteip?: string };
    if (!body.sitekey || !body.token) {
      return reply.code(400).send({ success: false, codes: ["ARGUS_INVALID_REQUEST"] });
    }
    let site;
    try {
      site = getSite(ctx, body.sitekey, req.ip);
    } catch {
      return reply.send({ success: false, codes: ["ARGUS_UNKNOWN_SITEKEY"] });
    }
    // Authenticate the caller: the supplied secret must belong to a configured site.
    if (body.secret !== undefined && body.secret !== site.secret) {
      return reply.code(401).send({ success: false, codes: ["GATEWAY_UNAUTHORIZED"] });
    }

    const provider = site.provider ?? "argus";

    // ---- Native Argus token ----
    if (provider === "argus") {
      // Opaque one-time token path.
      if (body.token.startsWith("opt_")) {
        const raw = await ctx.store.take(`argus:ot:${body.token}`);
        if (!raw) return reply.send({ success: false, provider: "argus", codes: ["TOKEN_INVALID_OR_USED"] });
        try {
          const c = JSON.parse(raw) as { ch?: string; rs?: number; exp?: number };
          const now = Math.floor(Date.now() / 1000);
          if (typeof c.exp === "number" && now > c.exp) return reply.send({ success: false, provider: "argus", codes: ["TOKEN_EXPIRED"] });
          return reply.send({ success: true, provider: "argus", challenge: c.ch, risk: c.rs });
        } catch {
          return reply.send({ success: false, provider: "argus", codes: ["TOKEN_MALFORMED"] });
        }
      }
      // Signed token path (offline HMAC).
      const r = verifyToken(body.token, site.secret, { sitekey: body.sitekey });
      if (!r.valid) return reply.send({ success: false, provider: "argus", codes: [r.code] });
      return reply.send({ success: true, provider: "argus", challenge: r.claims.ch, risk: r.claims.rs, issuedAt: r.claims.iat, expiresAt: r.claims.exp });
    }

    // ---- Third-party provider proxy ----
    const p = getProvider(provider);
    if (!p) return reply.code(404).send({ success: false, codes: [`PROVIDER_${provider.toUpperCase()}_UNAVAILABLE`] });
    try {
      const result = await p.verify(body.token, site.providerConfig, { remoteip: body.remoteip });
      return reply.send({
        success: result.success,
        provider: result.provider,
        codes: result.codes,
        challenge: result.challenge,
        risk: result.risk,
      });
    } catch (e) {
      req.log.error({ err: e, provider }, "provider verify failed");
      return reply.code(502).send({ success: false, provider, codes: ["PROVIDER_ERROR"] });
    }
  });
}
