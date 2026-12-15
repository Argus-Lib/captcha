import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import fp from "fastify-plugin";
import { deriveKeys, redactConfig } from "./keys.js";
import { registerRoutes } from "./routes/index.js";
import { MemoryStore } from "./store/memory.js";
import { RedisStore } from "./store/redis.js";
import type { ArgusOptions, Store } from "./types.js";

export interface ArgusContext {
  opts: ArgusOptions;
  keys: ReturnType<typeof deriveKeys>;
  store: Store;
  mode: "s" | "c";
}

async function resolveStore(opts: ArgusOptions): Promise<{ store: Store; mode: "s" | "c" }> {
  const wantCentral = opts.mode === "central" || Boolean(opts.redisUrl);
  if (wantCentral && opts.redisUrl) {
    try {
      const store = await RedisStore.create(opts.redisUrl);
      return { store, mode: "c" };
    } catch {
      // Fall back to memory with central guarantees degraded; log via caller.
      return { store: new MemoryStore(), mode: "c" };
    }
  }
  return { store: new MemoryStore(), mode: opts.mode === "central" ? "c" : "s" };
}

/** Register the Argus routes onto a Fastify instance (library mode). */
export const argusPlugin = fp(
  async (app: FastifyInstance, opts: ArgusOptions) => {
    const keys = deriveKeys(opts);
    const { store, mode } = await resolveStore(opts);
    const ctx: ArgusContext = { opts, keys, store, mode };

    app.decorate("argus", ctx);
    app.log.info({ config: redactConfig(opts), mode }, "argus initialized");

    await registerRoutes(app, ctx);

    app.addHook("onClose", async () => {
      await store.close();
    });
  },
  { name: "argus", fastify: "5.x" },
);

/** Build a standalone Fastify app with helmet + rate-limit + Argus. */
export async function buildApp(opts: ArgusOptions): Promise<FastifyInstance> {
  const serverOptions: FastifyServerOptions & { trustProxy: boolean } = {
    logger: opts.logger ?? true,
    trustProxy: typeof opts.trustProxy === "number" ? true : (opts.trustProxy ?? true),
    bodyLimit: 32 * 1024,
    routerOptions: { maxParamLength: 2048 },
    genReqId: () => `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
  };
  const app = Fastify(serverOptions);

  // Security headers. The widget page must be embeddable by arbitrary sites, so
  // X-Frame-Options is disabled and framing is governed by CSP frame-ancestors
  // (per-site origin is enforced in the challenge routes via embedOrigin).
  await app.register(helmet, {
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    xFrameOptions: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["*"],
        // Allow same-origin <iframe> (the built-in demo embeds the widget; the
        // widget page itself is same-origin with the service).
        frameSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'"],
      },
    },
  });

  await app.register(rateLimit, {
    global: false,
    max: opts.testMode ? 10_000 : 100,
    timeWindow: "1 minute",
  });

  // Cross-origin API: the web SDK is embedded by ANY site and calls this API
  // directly (inline rendering, no iframe). Mirror rust-server's permissive
  // CORS so browser preflights pass; the per-site origin allow-list is
  // enforced in the challenge routes via `embedOrigin`.
  await app.register(cors, {
    origin: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["content-type", "x-argus-ticket", "authorization"],
    exposedHeaders: ["x-argus-ticket", "x-argus-ticket-expires"],
    credentials: false,
  });

  await app.register(argusPlugin, opts);
  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    argus: ArgusContext;
  }
}
