// Demo SITE backend (the relying party).
// It serves a protected form and verifies the Argus token OFFLINE using only
// the site secret — no call to the Argus service.
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { verifyToken } from "@argus-lib/captcha-server";

const here = dirname(fileURLToPath(import.meta.url));

// In production these come from env; here defaults make the demo one-command.
const SITE_SECRET = process.env.ARGUS_SITE_SECRET ?? "ars_live_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c";
const ARGUS_URL = process.env.ARGUS_PUBLIC_URL ?? "http://localhost:8080";
const PORT = Number(process.env.DEMO_PORT ?? 5174);

const app = Fastify({ logger: true });

await app.register(fastifyStatic, {
  root: join(here, "public"),
  prefix: "/",
});

// Expose the demo runtime config to the browser.
app.get("/demo-config.js", async (_req, reply) => {
  reply.type("text/javascript").send(
    `window.ARGUS_DEMO = ${JSON.stringify({ sitekey: "ark_live_demo", endpoint: ARGUS_URL })};`,
  );
});

// A PROTECTED endpoint: rejects requests without a valid Argus token.
app.post("/api/submit", async (req, reply) => {
  const body = (req.body ?? {});
  if (!body.token) return reply.code(400).send({ ok: false, error: "missing captcha token" });

  const result = verifyToken(body.token, SITE_SECRET, {
    sitekey: "ark_live_demo",
    cdata: body.cdata,
  });
  if (!result.valid) {
    return reply.code(403).send({ ok: false, error: `captcha rejected: ${result.code}` });
  }
  // Accept the request only if the risk score is within policy.
  if (result.claims.rs > 80) {
    return reply.code(403).send({ ok: false, error: `risk too high: ${result.claims.rs}` });
  }
  return reply.send({
    ok: true,
    message: "Form accepted — you are human.",
    risk: result.claims.rs,
    challenge: result.claims.ch,
    messageEcho: body.message ?? "",
  });
});

await app.listen({ port: PORT, host: "0.0.0.0" });
app.log.info(`Demo site on http://localhost:${PORT} (verifies against ${ARGUS_URL})`);
