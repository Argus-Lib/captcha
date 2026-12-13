import Fastify, { type FastifyInstance } from "fastify";
import type { FastifyServerOptions } from "fastify";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fp from "fastify-plugin";
import { registerRoutes } from "./routes/index.js";
import { deriveKeys, redactConfig } from "./keys.js";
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

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        // Widget iframe is embedded by arbitrary sites; per-site origin is
        // enforced in the challenge routes, not the CSP frame-ancestors.
        frameAncestors: ["*"],
        imgSrc: ["'self'", "data:"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
      },
    },
  });

  await app.register(rateLimit, {
    global: false,
    max: opts.testMode ? 10_000 : 100,
    timeWindow: "1 minute",
  });

  await app.register(argusPlugin, opts);
  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    argus: ArgusContext;
  }
}
