import { existsSync, createReadStream, statSync } from "node:fs";
import { join, normalize, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import type { FastifyInstance } from "fastify";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

/** Locate the built web SDK dist directory (dev or packaged). */
function resolveWidgetDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.ARGUS_WIDGET_DIR,
    // packaged: node/server/dist -> ../../../web/dist (captcha root/web/dist)
    join(here, "..", "..", "..", "web", "dist"),
    join(process.cwd(), "..", "..", "web", "dist"),
    join(process.cwd(), "..", "web", "dist"),
    join(process.cwd(), "web", "dist"),
    join(here, "widget"),
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (existsSync(join(c, "widget.html"))) return c;
  }
  return null;
}

const WIDGET_DIR = resolveWidgetDir();

/**
 * Serves the iframe widget page and its assets under /v1/widget/*.
 * These files contain NO secrets; they are safe to serve publicly.
 */
export function widgetRoutes(app: FastifyInstance) {
  app.get("/v1/widget/*", async (req, reply) => {
    if (!WIDGET_DIR) {
      return reply.code(503).send({ ok: false, error: { code: "ARGUS_WIDGET_UNAVAILABLE", message: "widget not built" } });
    }
    const wildcard = (req.params as { "*": string })["*"] || "widget.html";
    const rel = wildcard === "" ? "widget.html" : wildcard;
    // Prevent path traversal.
    const safe = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
    const abs = join(WIDGET_DIR, safe);
    if (!abs.startsWith(WIDGET_DIR) || !existsSync(abs) || !statSync(abs).isFile()) {
      return reply.code(404).send({ ok: false });
    }
    const ext = extname(abs);
    return reply
      .header("Content-Type", MIME[ext] ?? "application/octet-stream")
      .header("Cache-Control", ext === ".html" ? "no-cache" : "public, max-age=3600")
      .header("X-Content-Type-Options", "nosniff")
      // These files are public and imported cross-origin by embedding sites.
      .header("Access-Control-Allow-Origin", "*")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      // Widget page may be framed by any site (per-site origin checked on init).
      .header("Content-Security-Policy", "frame-ancestors *")
      .send(createReadStream(abs));
  });

  // Convenience alias: /v1/widget (no slash) -> widget.html
  app.get("/v1/widget", async (_req, reply) => reply.redirect("/v1/widget/widget.html", 302));
}
