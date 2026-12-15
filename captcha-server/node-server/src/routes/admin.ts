import {
  fromView,
  generateSecret,
  generateSiteCredentials,
  toView,
} from "../config/index.js";
import type { FastifyInstance } from "fastify";
import type { ArgusContext } from "../app.js";
import { listProviders } from "../providers/index.js";
import type { SiteConfig, SiteView } from "../types.js";

/**
 * Internal admin / config API — manages sites + provider configuration on the
 * shared SQLite store. Guarded by `ARGUS_ADMIN_TOKEN` (header `x-argus-admin` or
 * `?token=`). Disabled entirely when no admin token is configured.
 *
 * Contract (SiteView, secrets masked) is shared with captcha-admin and the CLI
 * via @argus-lib/captcha-server/config.
 *
 *   GET    /admin/api/sites                 → list sites (grouped view, secrets redacted)
 *   GET    /admin/api/sites/:id             → one site (grouped view)
 *   POST   /admin/api/sites                 → create (generates siteKey/siteSecret)
 *   PUT    /admin/api/sites/:id             → update (grouped view input)
 *   DELETE /admin/api/sites/:id             → delete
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

  const guard = async (
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply,
  ) => {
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
    const merged: Record<string, SiteConfig> = { ...ctx.opts.sites, ...all };
    return reply.send({ sites: Object.entries(merged).map(([id, s]) => toView(id, s)) });
  });

  // Create a site with a server-GENERATED sitekey + site secret (shown once).
  app.post("/admin/api/sites", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const view = (req.body ?? {}) as Partial<SiteView>;
    const { siteKey, secret } = generateSiteCredentials();
    // Build over an empty base carrying the generated credentials, then apply the view.
    const seeded: SiteConfig = {
      kid: "k_default",
      secret,
      allowedOrigins: ["*"],
      challenges: ["behavior", "pow", "slider", "image"],
    };
    const site = fromView(view, seeded);
    ctx.opts.configDb.upsert(siteKey, site);
    ctx.opts.sites[siteKey] = site;
    // Show generated integration credentials ONCE.
    return reply.code(201).send({
      ok: true,
      siteKey,
      integration: { siteSecret: site.secret },
      provider: site.provider === "argus" ? { kind: "argus" } : { kind: site.provider },
    });
  });

  app.get("/admin/api/sites/:id", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const id = (req.params as { id: string }).id;
    const s = (ctx.opts.configDb.get(id) as SiteConfig | null) ?? ctx.opts.sites[id];
    if (!s) return reply.code(404).send({ ok: false, error: "not found" });
    return reply.send(toView(id, s));
  });

  app.put("/admin/api/sites/:id", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const id = (req.params as { id: string }).id;
    const view = (req.body ?? {}) as Partial<SiteView> & { regenerateSecret?: boolean };
    if (!id) return reply.code(400).send({ ok: false, error: "sitekey required" });
    const existing = (ctx.opts.configDb.get(id) as SiteConfig | null) ?? ctx.opts.sites[id];
    const rotatedSecret = view.regenerateSecret ? generateSecret() : undefined;
    const site = fromView(view, existing, rotatedSecret);
    if (!site.secret) return reply.code(400).send({ ok: false, error: "secret required" });
    ctx.opts.configDb.upsert(id, site);
    ctx.opts.sites[id] = site; // reflect live
    return reply.send({
      ok: true,
      siteKey: id,
      ...(rotatedSecret ? { integration: { siteSecret: rotatedSecret } } : {}),
    });
  });

  app.delete("/admin/api/sites/:id", async (req, reply) => {
    if (!(await guard(req, reply))) return;
    const id = (req.params as { id: string }).id;
    const removed = ctx.opts.configDb.delete(id);
    delete ctx.opts.sites[id];
    return reply.send({ ok: true, removed });
  });
}
