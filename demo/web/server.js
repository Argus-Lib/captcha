// Demo SITE backend — the relying party.
// It serves a protected form + the self-contained inline SDK bundle, and
// verifies the Argus token using the verify SDK's MIDDLEWARE: the token comes
// from the X-Argus-Token header, the middleware checks configured routes only,
// and the business handler never touches the token.
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { argusFastifyGuard } from "@argus-lib/captcha-verify";

const here = dirname(fileURLToPath(import.meta.url));

const SITEKEY = process.env.ARGUS_SITEKEY ?? "ark_live_demo";
const SITE_SECRET =
  process.env.ARGUS_SITE_SECRET ?? "ars_live_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c";
const ARGUS_URL = process.env.ARGUS_PUBLIC_URL ?? "http://localhost:8780";
// "signed" -> verify offline with the secret; "opaque" -> call ARGUS_URL/v1/siteverify.
const TOKEN_MODE = process.env.ARGUS_TOKEN_MODE === "opaque" ? "opaque" : "signed";
const PORT = Number(process.env.DEMO_PORT ?? 5174);
// The inline SDK bundle (built by web/: web/dist/index.js), served at /sdk/.
const SDK_DIST = process.env.ARGUS_SDK_DIST ?? join(here, "../../frontend-sdk/web-captcha/dist");
const SDK_JS = join(SDK_DIST, "index.js");
if (!existsSync(SDK_JS)) {
  console.error(
    `SDK bundle not found at ${SDK_JS} — build it with: pnpm --filter @argus-lib/captcha-web build`,
  );
  process.exit(1);
}

const app = Fastify({ logger: true });

await app.register(fastifyStatic, { root: join(here, "public"), prefix: "/" });

// Serve the self-contained SDK bundle (dist/index.js) at /sdk/index.js.
app.get("/sdk/index.js", async (_req, reply) => {
  reply
    .type("text/javascript")
    .header("cache-control", "no-store")
    .send(readFileSync(SDK_JS, "utf8"));
});

app.get("/demo-config.js", async (_req, reply) => {
  reply.type("text/javascript").send(
    `window.ARGUS_DEMO = ${JSON.stringify({
      sitekey: SITEKEY,
      endpoint: ARGUS_URL,
      endpoints: {
        node: process.env.ARGUS_NODE_URL ?? "http://localhost:8780",
        rust: process.env.ARGUS_RUST_URL ?? "http://localhost:8781",
      },
    })};`,
  );
});

// MIDDLEWARE: verify the X-Argus-Token header, only on the protected route.
await app.register(argusFastifyGuard, {
  sitekey: SITEKEY,
  secret: SITE_SECRET,
  mode: TOKEN_MODE,
  verifyUrl: ARGUS_URL,
  header: "x-argus-token",
  routes: ["POST /api/submit"], // ← zero intrusion: only this route is guarded
  maxRisk: 80,
});

// Protected handler — NO captcha code here. If it runs, the token was valid.
app.post("/api/submit", async (req, reply) => {
  const body = req.body ?? {};
  const claims = (req.argus && req.argus.claims) || undefined;
  return reply.send({
    ok: true,
    message: "Form accepted — you are human.",
    risk: claims?.risk,
    challenge: claims?.challenge,
    messageEcho: body.message ?? "",
  });
});

await app.listen({ port: PORT, host: "0.0.0.0" });
app.log.info(
  `Demo site on http://localhost:${PORT} (${TOKEN_MODE} verify against ${ARGUS_URL}, sitekey ${SITEKEY})`,
);
