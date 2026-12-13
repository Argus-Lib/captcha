import type { ArgusContext } from "../app.js";

export function healthRoutes(app: import("fastify").FastifyInstance, ctx: ArgusContext) {
  app.get("/v1/healthz", async () => ({ ok: true, service: "argus" }));
  app.get("/v1/readyz", async (_req, reply) => {
    try {
      await ctx.store.get("argus:ready");
      return reply.send({ ok: true, mode: ctx.mode });
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });
}
