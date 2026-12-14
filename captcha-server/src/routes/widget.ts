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
    // packaged: captcha-server/dist -> ../../web/dist? No: widget lives at
    // captcha-server/web/dist. From dist/routes/up: ../../web/dist.
    join(here, "..", "..", "web", "dist"),
    join(process.cwd(), "web", "dist"),
    join(process.cwd(), "..", "web", "dist"),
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

/**
 * Built-in demo page served at "/" so a single Argus service is
 * self-demonstrating (one service, one port). Uses the same-origin widget SDK and
 * posts to /v1/demo/submit, which verifies the token OFFLINE with the site secret
 * — the exact pattern a real site backend uses.
 */
export function demoPageRoutes(app: FastifyInstance, opts: { sitekey: string; siteSecret: string }) {
  // Loaded as an external module (script-src 'self') to satisfy helmet's CSP —
  // no inline script, so the strict policy stays in place for the whole service.
  const demoJs = `
const cfg = { sitekey: ${JSON.stringify(opts.sitekey)}, endpoint: location.origin };
const { ArgusCaptcha } = await import(location.origin + "/v1/widget/index.js");
let cap = null;
function build(c){
  cap?.destroy();
  document.getElementById("result").className = "result";
  document.getElementById("submit").disabled = true;
  cap = new ArgusCaptcha({ sitekey: cfg.sitekey, endpoint: cfg.endpoint, challenge: c, theme: "light", language: "en",
    onSuccess: (r) => {
      document.getElementById("_t").value = r.token;
      document.getElementById("submit").disabled = false;
      const el = document.getElementById("result");
      el.className = "result ok";
      el.textContent = "\\u2705 Verified (" + r.challenge + ", risk " + r.risk + ") \\u2014 submit enabled.";
    },
    onError: (e) => { const el = document.getElementById("result"); el.className = "result err"; el.textContent = "\\u274c " + e.code + " \\u2014 " + e.message; },
  });
  cap.mount(document.getElementById("argus"));
  cap.execute().catch(() => {});
}
const hidden = document.createElement("input"); hidden.type = "hidden"; hidden.id = "_t";
document.getElementById("form").appendChild(hidden);
document.getElementById("tabs").addEventListener("click", (e) => {
  const t = e.target.closest(".tab"); if (!t) return;
  for (const el of document.querySelectorAll(".tab")) el.classList.remove("active");
  t.classList.add("active"); build(t.dataset.c);
});
document.getElementById("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const el = document.getElementById("result");
  // Token travels in a header (X-Argus-Token) — the middleware reads it; the
  // business handler never touches the token.
  const r = await fetch("/v1/demo/submit", { method: "POST",
    headers: { "content-type": "application/json", "X-Argus-Token": hidden.value },
    body: JSON.stringify({ message: document.getElementById("msg").value }) });
  const d = await r.json();
  el.className = "result " + (d.ok ? "ok" : "err");
  el.textContent = d.ok ? "\\u2705 " + d.message : "\\u274c " + d.error;
});
build("auto");
`;

  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Argus CAPTCHA — demo</title>
<style>
  :root{--fg:#111827;--muted:#6b7280;--bg:#f9fafb;--card:#fff;--border:#e5e7eb;--accent:#2563eb}
  *{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg)}
  .wrap{max-width:640px;margin:0 auto;padding:40px 20px}h1{font-size:22px;margin:0 0 4px}
  .sub{color:var(--muted);margin:0 0 24px}.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:24px;margin-bottom:20px}
  .tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
  .tab{padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:#fff;cursor:pointer;font-size:13px}
  .tab.active{border-color:var(--accent);color:var(--accent)}
  textarea{width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font:inherit}
  button.submit{margin-top:14px;padding:11px 18px;border:0;border-radius:8px;background:var(--accent);color:#fff;cursor:pointer}
  button.submit:disabled{opacity:.5}.result{margin-top:14px;padding:12px;border-radius:8px;font-size:14px;display:none}
  .result.ok{display:block;background:#ecfdf5;color:#065f46}.result.err{display:block;background:#fef2f2;color:#991b1b}
  code{background:#f3f4f6;padding:1px 5px;border-radius:4px}
</style></head><body><div class="wrap">
  <h1>Argus CAPTCHA — running</h1>
  <p class="sub">One service, one port. This page loads the same-origin widget and the demo backend verifies the token <b>offline</b>.</p>
  <div class="card">
    <div class="tabs" id="tabs">
      <button class="tab active" data-c="auto">Auto (I'm human)</button>
      <button class="tab" data-c="pow">PoW</button>
      <button class="tab" data-c="slider">Slider</button>
      <button class="tab" data-c="image">Image</button>
      <button class="tab" data-c="behavior">Behavior</button>
    </div>
    <div id="argus"></div>
  </div>
  <div class="card">
    <form id="form"><textarea id="msg" rows="2" placeholder="Type a message…"></textarea><br>
      <button class="submit" id="submit" type="submit" disabled>Submit (protected)</button>
      <div class="result" id="result"></div></form>
  </div>
</div>
<script type="module" src="/v1/demo.js"></script></body></html>`;

  app.get("/", async (_req, reply) => reply.type("text/html").send(page));
  app.get("/v1/demo.js", async (_req, reply) =>
    reply.type("text/javascript").header("Cache-Control", "no-cache").send(demoJs),
  );

  // Demo submit: verifies the token the way a real site backend would.
  // Reads the token from the X-Argus-Token header (the middleware pattern) with
  // a body fallback. Supports both token models.
  app.post("/v1/demo/submit", async (req, reply) => {
    const body = (req.body ?? {}) as { token?: string; message?: string };
    const hdr = req.headers["x-argus-token"];
    const token = (typeof hdr === "string" ? hdr : undefined) ?? body.token;
    if (!token) return reply.code(400).send({ ok: false, error: "missing captcha token" });

    if (token.startsWith("opt_")) {
      // ONLINE path — the service consumes the one-time token.
      const r = await fetch(new URL("/v1/siteverify", `http://127.0.0.1:${process.env.PORT ?? 8080}`), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret: opts.siteSecret, response: token, sitekey: opts.sitekey }),
      });
      const j = (await r.json()) as { success: boolean; challenge?: string; risk?: number; codes?: string[] };
      if (!j.success) return reply.code(403).send({ ok: false, error: `captcha rejected: ${j.codes?.join(",")}` });
      if ((j.risk ?? 0) > 80) return reply.code(403).send({ ok: false, error: `risk too high: ${j.risk}` });
      return reply.send({ ok: true, message: `accepted via siteverify (challenge=${j.challenge}, risk=${j.risk})` });
    }

    // OFFLINE path — signed HMAC token.
    const { verifyToken } = await import("@argus-lib/captcha-core");
    const r = verifyToken(token, opts.siteSecret, { sitekey: opts.sitekey });
    if (!r.valid) return reply.code(403).send({ ok: false, error: `captcha rejected: ${r.code}` });
    if (r.claims.rs > 80) return reply.code(403).send({ ok: false, error: `risk too high: ${r.claims.rs}` });
    return reply.send({ ok: true, message: `accepted offline (challenge=${r.claims.ch}, risk=${r.claims.rs})` });
  });
}
