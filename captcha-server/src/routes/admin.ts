import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import type { ArgusContext } from "../app.js";
import type { SiteConfig } from "../types.js";
import { listProviders } from "../providers/index.js";

const b64url = (b: Buffer) => b.toString("base64url");

/**
 * Internal admin / config API — manages sites + provider configuration.
 * Guarded by `ARGUS_ADMIN_TOKEN` (header `x-argus-admin` or `?token=`). Disabled
 * entirely when no admin token is configured.
 *
 *   GET    /admin/api/sites                 → list sites (secrets redacted)
 *   GET    /admin/api/sites/:id             → one site (secret redacted)
 *   PUT    /admin/api/sites/:id             → create/replace a site
 *   DELETE /admin/api/sites/:id             → delete a site
 *   GET    /admin/api/providers             → available provider names
 */
export function adminRoutes(app: FastifyInstance, ctx: ArgusContext) {
  const token = ctx.opts.adminToken;
  if (!token) return; // admin disabled

  const authorized = (req: import("fastify").FastifyRequest): boolean => {
    const h = req.headers["x-argus-admin"];
    const q = (req.query as { token?: string } | undefined)?.token;
    return h === token || q === token;
  };

  const redact = (s: SiteConfig) => ({
    ...s,
    secret: s.secret ? mask(s.secret) : "",
    providerConfig: s.providerConfig
      ? { ...s.providerConfig, appSecret: s.providerConfig.appSecret ? mask(s.providerConfig.appSecret) : undefined }
      : undefined,
  });

  const guard = async (req: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) => {
    if (!authorized(req)) {
      reply.code(401).send({ ok: false, error: "unauthorized" });
      return false;
    }
    if (!ctx.opts.configDb) {
      reply.code(503).send({ ok: false, error: "config DB not enabled (set ARGUS_CONFIG_DB)" });
      return false;
    }
    return true;
  };

  app.get("/admin/api/providers", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    return reply.send({ providers: ["argus", ...listProviders()] });
  });

  app.get("/admin/api/sites", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const all = ctx.opts.configDb.all() as Record<string, SiteConfig>;
    // include bootstrap (env/JSON) sites too, merged with DB
    const merged: Record<string, SiteConfig> = { ...ctx.opts.sites, ...all };
    return reply.send({ sites: Object.entries(merged).map(([id, s]) => ({ sitekey: id, ...redact(s) })) });
  });

  // Create a site with a server-GENERATED sitekey + site secret (shown once).
  // Body may include provider/providerConfig/options; sitekey & secret are NOT
  // taken from the client — they are generated here.
  app.post("/admin/api/sites", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const body = (req.body ?? {}) as Partial<SiteConfig> & { label?: string };
    const sitekey = `ark_live_${b64url(randomBytes(9))}`;
    const secret = `ars_live_${b64url(randomBytes(24))}`;
    const site: SiteConfig = {
      kid: body.kid ?? "k_default",
      secret, // generated
      provider: body.provider ?? "argus",
      providerConfig: body.providerConfig, // appId/appSecret come from the vendor (manual)
      allowedOrigins: body.allowedOrigins ?? ["*"],
      accessibleIps: body.accessibleIps ?? [],
      challenges: body.challenges ?? ["behavior", "pow", "slider", "image"],
      tokenMode: body.tokenMode ?? "signed",
      disabled: body.disabled ?? false,
    };
    ctx.opts.configDb.upsert(sitekey, site);
    ctx.opts.sites[sitekey] = site;
    // Show generated credentials ONCE (the secret is never returned on list).
    return reply.code(201).send({ ok: true, sitekey, secret, provider: site.provider });
  });

  app.get("/admin/api/sites/:id", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const id = (req.params as { id: string }).id;
    const s = (ctx.opts.configDb.get(id) as SiteConfig | null) ?? ctx.opts.sites[id];
    if (!s) return reply.code(404).send({ ok: false, error: "not found" });
    return reply.send({ sitekey: id, ...redact(s) });
  });

  app.put("/admin/api/sites/:id", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const id = (req.params as { id: string }).id;
    const body = (req.body ?? {}) as Partial<SiteConfig> & { providerConfig?: SiteConfig["providerConfig"]; regenerateSecret?: boolean };
    if (!id) return reply.code(400).send({ ok: false, error: "sitekey required" });
    // Merge with existing so partial updates work; a provided secret is used as-is
    // (masked values coming back from the UI are replaced only if non-masked).
    const existing = (ctx.opts.configDb.get(id) as SiteConfig | null) ?? ctx.opts.sites[id];
    // Secret rotation: regenerate a fresh site secret on demand.
    const rotatedSecret = body.regenerateSecret ? `ars_live_${b64url(randomBytes(24))}` : undefined;
    const site: SiteConfig = {
      kid: body.kid ?? existing?.kid ?? "k_default",
      secret: rotatedSecret ?? unmask(body.secret) ?? existing?.secret ?? "",
      provider: body.provider ?? existing?.provider ?? "argus",
      providerConfig: body.providerConfig ?? existing?.providerConfig,
      allowedOrigins: body.allowedOrigins ?? existing?.allowedOrigins ?? ["*"],
      accessibleIps: body.accessibleIps ?? existing?.accessibleIps ?? [],
      challenges: body.challenges ?? existing?.challenges ?? ["behavior", "pow", "slider", "image"],
      tokenMode: body.tokenMode ?? existing?.tokenMode ?? "signed",
      disabled: body.disabled ?? existing?.disabled ?? false,
    };
    if (!site.secret) return reply.code(400).send({ ok: false, error: "secret required" });
    if (site.providerConfig?.appSecret) site.providerConfig.appSecret = unmask(site.providerConfig.appSecret) ?? site.providerConfig.appSecret;
    ctx.opts.configDb.upsert(id, site);
    // Reflect live: replace in the running sites map so new challenges use it.
    ctx.opts.sites[id] = site;
    // Return the rotated secret once (only when rotated).
    return reply.send({ ok: true, sitekey: id, ...(rotatedSecret ? { secret: rotatedSecret } : {}) });
  });

  app.delete("/admin/api/sites/:id", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const id = (req.params as { id: string }).id;
    const removed = ctx.opts.configDb.delete(id);
    delete ctx.opts.sites[id];
    return reply.send({ ok: true, removed });
  });
}

const MASK = "••••••";
function mask(s: string): string {
  return s.length <= 4 ? MASK : `${MASK}${s.slice(-4)}`;
}
/** A masked value round-tripping from the UI should keep the existing secret. */
function unmask(s: string | undefined): string | undefined {
  if (s === undefined) return undefined;
  if (s.startsWith(MASK)) return undefined; // came back masked → keep existing
  return s;
}
