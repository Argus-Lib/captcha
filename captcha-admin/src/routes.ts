import type { SiteView } from "@argus-lib/captcha-server/config";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { adminCookie, tokenMatches } from "./auth.js";
import type { ConfigBackend } from "./backend.js";

export interface RouteDeps {
  backend: ConfigBackend;
  authed: (req: FastifyRequest) => boolean;
  adminToken: string;
}

/** Convert form-style dotted keys ("integration.allowedOrigins") into a SiteView. */
function viewFromForm(body: Record<string, unknown>): Partial<SiteView> {
  const g = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : "");
  const csv = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  const integration: Partial<SiteView["integration"]> = {
    kid: g("kid") || "k_default",
    tokenMode: g("tokenMode") === "opaque" ? "opaque" : "signed",
    allowedOrigins: csv(g("allowedOrigins")),
    accessibleIps: csv(g("accessibleIps")),
    challenges: csv(g("challenges")),
    disabled: g("disabled") === "1",
  };
  if (g("ttlSec")) integration.ttlSec = Number(g("ttlSec"));
  if (g("tokenTtlSec")) integration.tokenTtlSec = Number(g("tokenTtlSec"));
  if (!integration.allowedOrigins?.length) integration.allowedOrigins = ["*"];
  if (!integration.challenges?.length)
    integration.challenges = ["behavior", "pow", "slider", "image"];
  const kind = g("provider") || "argus";
  let provider: SiteView["provider"] = { kind: "argus" };
  if (kind !== "argus") {
    provider = { kind };
    if (g("appId")) (provider as { appId?: string }).appId = g("appId");
    const appSecret = g("appSecret");
    if (appSecret && !appSecret.startsWith("••"))
      (provider as { appSecret?: string }).appSecret = appSecret;
    const options = g("options").trim();
    if (options) {
      try {
        (provider as { options?: Record<string, unknown> }).options = JSON.parse(options);
      } catch {
        // ignore invalid JSON; keep the rest
      }
    }
  }
  // siteSecret is optional on input (masked/kept); cast for the SiteView shape.
  return { integration: integration as SiteView["integration"], provider };
}

function renderError(reply: import("fastify").FastifyReply, code: number, message: string) {
  return reply.code(code).view("error.ejs", { message });
}

export function registerPageRoutes(app: FastifyInstance, deps: RouteDeps) {
  const { backend, authed } = deps;

  // ---- auth ----
  app.get("/", async (_req, reply) => reply.redirect(authed(_req) ? "/sites" : "/login"));

  app.get("/login", async (_req, reply) =>
    reply.view("login.ejs", { mode: backend.mode, error: null }),
  );

  app.post("/login", async (req, reply) => {
    const body = (req.body ?? {}) as { token?: string };
    if (!tokenMatches(deps.adminToken, body.token)) {
      return reply.code(401).view("login.ejs", { mode: backend.mode, error: "令牌无效" });
    }
    reply.setCookie(adminCookie.name, body.token as string, adminCookie.options);
    return reply.redirect("/sites");
  });

  app.post("/logout", async (_req, reply) => {
    reply.clearCookie(adminCookie.name, { path: "/" });
    return reply.redirect("/login");
  });

  // ---- sites ----
  app.get("/sites", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    const sites = await backend.list();
    return reply.view("sites.ejs", { sites, mode: backend.mode });
  });

  app.get("/sites/new", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    const providers = await backend.providers();
    return reply.view("editor.ejs", { site: null, siteKey: "", providers, mode: backend.mode });
  });

  app.post("/sites", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    try {
      const r = await backend.create(viewFromForm(req.body as Record<string, unknown>));
      return reply.view("issued.ejs", {
        siteKey: r.siteKey,
        siteSecret: r.siteSecret,
        rotated: false,
      });
    } catch (e) {
      return renderError(reply, 400, e instanceof Error ? e.message : "create failed");
    }
  });

  app.get("/sites/:id", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    const id = (req.params as { id: string }).id;
    const site = await backend.get(id);
    if (!site) return renderError(reply, 404, `站点不存在：${id}`);
    const providers = await backend.providers();
    return reply.view("editor.ejs", { site, siteKey: id, providers, mode: backend.mode });
  });

  app.post("/sites/:id", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    const id = (req.params as { id: string }).id;
    try {
      const r = await backend.update(id, viewFromForm(req.body as Record<string, unknown>));
      return reply.view("issued.ejs", {
        siteKey: id,
        siteSecret: r.siteSecret ?? null,
        rotated: false,
        saved: true,
      });
    } catch (e) {
      return renderError(reply, 400, e instanceof Error ? e.message : "update failed");
    }
  });

  app.post("/sites/:id/rotate", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    const id = (req.params as { id: string }).id;
    try {
      const r = await backend.update(id, {}, { rotateSecret: true });
      return reply.view("issued.ejs", {
        siteKey: id,
        siteSecret: r.siteSecret ?? null,
        rotated: true,
      });
    } catch (e) {
      return renderError(reply, 400, e instanceof Error ? e.message : "rotate failed");
    }
  });

  app.post("/sites/:id/delete", async (req, reply) => {
    if (!authed(req)) return reply.redirect("/login");
    await backend.remove((req.params as { id: string }).id);
    return reply.redirect("/sites");
  });
}
