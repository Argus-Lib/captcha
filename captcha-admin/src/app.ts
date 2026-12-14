import { fileURLToPath } from "node:url";
import cookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import fastifyStatic from "@fastify/static";
import view from "@fastify/view";
import ejs from "ejs";
import Fastify, { type FastifyInstance } from "fastify";
import { adminCookie, tokenMatches } from "./auth.js";
import { type ConfigBackend, createBackend } from "./backend.js";
import { registerPageRoutes } from "./routes.js";

export interface AdminOptions {
  /** Shared admin token required to log in (ARGUS_ADMIN_TOKEN). */
  adminToken: string;
  /** The config backend (local SQLite or remote server API). */
  backend: ConfigBackend;
  logger?: boolean;
}

const ROOT = fileURLToPath(new URL("./", import.meta.url));

const PAGE_CSP =
  "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export async function buildAdmin(opts: AdminOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? true, trustProxy: true });

  // Compute alongside the static engine at call time (robust under bundling).
  const viewRoot = fileURLToPath(new URL("./views", import.meta.url));
  const publicRoot = fileURLToPath(new URL("./public", import.meta.url));

  await app.register(cookie);
  await app.register(formbody);
  await app.register(fastifyStatic, { root: publicRoot, prefix: "/assets/", index: false });
  await app.register(view, { engine: { ejs }, root: viewRoot });

  app.addHook("onSend", async (_req, reply) => {
    reply.header("Content-Security-Policy", PAGE_CSP);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
  });

  const authed = (req: import("fastify").FastifyRequest): boolean =>
    tokenMatches(opts.adminToken, req.cookies?.[adminCookie.name]);

  registerPageRoutes(app, { backend: opts.backend, authed, adminToken: opts.adminToken });

  app.addHook("onClose", async () => opts.backend.close());
  return app;
}

/**
 * Bootstrap from environment:
 *   ARGUS_ADMIN_TOKEN   shared admin token (required)
 *   ARGUS_CONFIG_DB     local SQLite config path       ┐ pick one
 *   ARGUS_ADMIN_API     remote server base URL         ┘ (+ ARGUS_ADMIN_TOKEN)
 *   PORT / HOST, ADMIN_LOGGER=0 to silence the logger
 */
export async function startFromEnv(
  env: Record<string, string | undefined>,
): Promise<FastifyInstance> {
  const adminToken = env.ARGUS_ADMIN_TOKEN;
  if (!adminToken) throw new Error("ARGUS_ADMIN_TOKEN is required to run captcha-admin");
  const backend = await createBackend(env);
  const app = await buildAdmin({ adminToken, backend, logger: env.ADMIN_LOGGER !== "0" });
  const port = Number(env.PORT ?? 8090);
  const host = env.HOST ?? "0.0.0.0";
  await app.listen({ port, host });
  app.log.info(`captcha-admin (${backend.mode}) on http://${host}:${port}`);
  return app;
}
