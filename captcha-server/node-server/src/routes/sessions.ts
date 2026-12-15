import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import { b64urlEncode } from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";
import type { SiteConfig } from "../types.js";
import { getSite } from "./helpers.js";
import { getProvider } from "../providers/index.js";

/**
 * Session-based verification.
 *
 * A business backend opens a session (authenticated by its site secret), hands
 * the resulting `sessionId` + `clientToken` to its frontend, the frontend runs
 * the challenge/vendor widget WITHIN that session, then the backend checks the
 * session (one-time) to confirm the human passed.
 *
 *   1. POST /v1/session            {sitekey, secret, cdata?}   (backend)
 *        → { sessionId, clientToken, provider, widget, expiresAt }
 *   2. GET  /v1/session/:id        ?ct=<clientToken>          (frontend init)
 *        → { provider, widget, status, expiresAt }   — tells the SDK what to load
 *   3. POST /v1/session/:id/complete {clientToken, token}      (frontend, after solving)
 *        → { success }  — verifies the token and marks the session completed
 *   4. POST /v1/session/:id/verify  {secret}                  (backend, one-time)
 *        → { success, provider, challenge?, risk? }  — consumes the session
 */

interface SessionRecord {
  sitekey: string;
  provider: string;
  /** hash of the clientToken (never store the raw token) */
  ctHash: string;
  status: "pending" | "completed";
  cdata?: string;
  iat: number;
  exp: number;
  /** populated on completion */
  challenge?: string;
  risk?: number;
}

const SESSION_TTL = 300;
const SESSION_PREFIX = "argus:session:";

function key(id: string): string {
  return SESSION_PREFIX + id;
}

/** deterministic hash of the client token for at-rest comparison. */
function ctHash(token: string): string {
  return simpleHash(token);
}
function simpleHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

async function loadSession(ctx: ArgusContext, id: string): Promise<SessionRecord | null> {
  const raw = await ctx.store.get(key(id));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionRecord;
  } catch {
    return null;
  }
}

function widgetFor(site: { provider?: string; providerConfig?: import("../types.js").ProviderConfig }, sitekey: string) {
  const provider = site.provider ?? "argus";
  if (provider === "argus") {
    // The web SDK renders the Argus challenge inline (self-hosted by the page);
    // the server does not serve widget files.
    return { provider: "argus", selfHosted: true, sitekey };
  }
  const p = getProvider(provider);
  if (!p) return { provider, selfHosted: false, error: `provider '${provider}' unavailable` };
  const spec = p.widget(site.providerConfig);
  return { provider: spec.provider, selfHosted: false, scriptUrl: spec.scriptUrl, siteKey: spec.siteKey, options: spec.options, sitekey };
}

export function sessionRoutes(app: FastifyInstance, ctx: ArgusContext) {
  // 1) Backend opens a session.
  app.post("/v1/session", async (req, reply) => {
    const body = (req.body ?? {}) as { sitekey?: string; secret?: string; cdata?: string };
    if (!body.sitekey || !body.secret) return reply.code(400).send({ ok: false, error: "sitekey+secret required" });
    let site: SiteConfig;
    try {
      site = getSite(ctx, body.sitekey, req.ip);
    } catch {
      return reply.send({ ok: false, error: "unknown site" });
    }
    if (body.secret !== site.secret) return reply.code(401).send({ ok: false, error: "unauthorized" });

    const sessionId = `sess_${b64urlEncode(randomBytes(18))}`;
    const clientToken = b64urlEncode(randomBytes(24));
    const now = Math.floor(Date.now() / 1000);
    const exp = now + SESSION_TTL;
    const rec: SessionRecord = {
      sitekey: body.sitekey,
      provider: site.provider ?? "argus",
      ctHash: ctHash(clientToken),
      status: "pending",
      cdata: body.cdata,
      iat: now,
      exp,
    };
    await ctx.store.set(key(sessionId), JSON.stringify(rec), SESSION_TTL);
    return reply.send({
      ok: true,
      sessionId,
      clientToken,
      provider: rec.provider,
      widget: widgetFor(site, body.sitekey),
      expiresAt: exp,
    });
  });

  // 2) Frontend init: confirm the client token and get what to render.
  app.get("/v1/session/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const ct = (req.query as { ct?: string }).ct;
    const rec = await loadSession(ctx, id);
    if (!rec) return reply.code(404).send({ ok: false, error: "session not found" });
    if (Math.floor(Date.now() / 1000) > rec.exp) return reply.code(410).send({ ok: false, error: "session expired" });
    if (!ct || ctHash(ct) !== rec.ctHash) return reply.code(403).send({ ok: false, error: "invalid client token" });
    const site = ctx.opts.sites[rec.sitekey];
    if (!site) return reply.code(404).send({ ok: false, error: "unknown site" });
    return reply.send({
      ok: true,
      provider: rec.provider,
      status: rec.status,
      widget: widgetFor(site, rec.sitekey),
      expiresAt: rec.exp,
    });
  });

  // 3) Frontend completes: verify the token and mark the session completed.
  app.post("/v1/session/:id/complete", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { clientToken?: string; token?: string };
    const rec = await loadSession(ctx, id);
    if (!rec) return reply.code(404).send({ success: false, error: "session not found" });
    if (!body.clientToken || ctHash(body.clientToken) !== rec.ctHash) return reply.code(403).send({ success: false, error: "invalid client token" });
    if (rec.status === "completed") return reply.send({ success: true });
    if (!body.token) return reply.code(400).send({ success: false, error: "token required" });

    const site = ctx.opts.sites[rec.sitekey];
    if (!site) return reply.code(404).send({ success: false, error: "unknown site" });

    // Reuse the unified /v1/verify logic by internal call (forward the client IP
    // so per-site accessibleIps is evaluated against the real caller).
    const vres = await app.inject({
      method: "POST",
      url: "/v1/verify",
      remoteAddress: req.ip,
      payload: { sitekey: rec.sitekey, token: body.token, secret: site.secret, remoteip: req.ip },
    });
    const vr = vres.json() as { success: boolean; challenge?: string; risk?: number; codes?: string[] };
    if (!vr.success) return reply.send({ success: false, codes: vr.codes });

    rec.status = "completed";
    rec.challenge = vr.challenge;
    rec.risk = vr.risk;
    const ttl = Math.max(1, rec.exp - Math.floor(Date.now() / 1000));
    await ctx.store.set(key(id), JSON.stringify(rec), ttl);
    return reply.send({ success: true });
  });

  // 4) Backend verifies the session (one-time consume).
  app.post("/v1/session/:id/verify", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { secret?: string };
    const raw = await ctx.store.take(key(id)); // consume-once
    if (!raw) return reply.send({ success: false, codes: ["SESSION_INVALID_OR_USED"] });
    let rec: SessionRecord;
    try {
      rec = JSON.parse(raw) as SessionRecord;
    } catch {
      return reply.send({ success: false, codes: ["SESSION_MALFORMED"] });
    }
    const site = ctx.opts.sites[rec.sitekey];
    if (!site || body.secret !== site.secret) return reply.code(401).send({ success: false, codes: ["UNAUTHORIZED"] });
    if (Math.floor(Date.now() / 1000) > rec.exp) return reply.send({ success: false, codes: ["SESSION_EXPIRED"] });
    if (rec.status !== "completed") return reply.send({ success: false, codes: ["SESSION_NOT_COMPLETED"] });
    return reply.send({ success: true, provider: rec.provider, challenge: rec.challenge, risk: rec.risk });
  });
}
