import fp from "fastify-plugin";
import { argusGuard, type GuardOptions } from "./guard.js";

/**
 * Fastify plugin: registers an onRequest hook that guards configured routes.
 * Wrapped with fastify-plugin so the hook applies to routes registered in the
 * PARENT scope — a plain `app.register()` would scope the hook only to the plugin.
 *
 *   await app.register(argusFastifyGuard, { sitekey, secret, routes: ["POST /api/*"] });
 *
 * On success, `request.argus.claims` is populated.
 */
// biome-ignore lint/suspicious/noExplicitAny: fastify without a hard dep
export const argusFastifyGuard = fp(
  async function argusGuardPlugin(app: any, options: GuardOptions) {
    const guard = argusGuard(options);
    app.decorateRequest("argus", null);
    app.addHook("onRequest", async (request: any, reply: any) => {
      const path = request.url.split("?")[0];
      if (!guard.applies(request.method, path)) return;
      const headerName = (options.header ?? "x-argus-token").toLowerCase();
      const token = request.headers[headerName];
      if (!token) {
        await reply.code(403).send({ ok: false, error: "captcha_required", code: "TOKEN_MISSING" });
        return;
      }
      try {
        request.argus = { claims: await guard.verify(Array.isArray(token) ? token[0] : token) };
      } catch (e) {
        const code = e instanceof Error ? e.message : "VERIFY_ERROR";
        await reply.code(403).send({ ok: false, error: "captcha_required", code });
      }
    });
  },
  { name: "argus-guard", fastify: "5.x" },
);
