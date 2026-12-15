import type { FastifyInstance } from "fastify";
import type { ArgusContext } from "../app.js";
import { adminRoutes } from "./admin.js";
import { assetRoutes } from "./asset.js";
import { challengeRoutes } from "./challenge.js";
import { verifyGatewayRoutes } from "./gateway.js";
import { healthRoutes } from "./health.js";
import { sessionRoutes } from "./sessions.js";
import { siteverifyRoutes } from "./siteverify.js";
import { testRoutes } from "./test.js";

/**
 * Pure API surface — no admin page, no demo page, no static widget serving. The
 * web widget is rendered inline by @argus-lib/captcha-web; management UI is the
 * standalone captcha-admin app; the server exposes the captcha API + the config
 * API that admin/CLI drive.
 */
export async function registerRoutes(app: FastifyInstance, ctx: ArgusContext): Promise<void> {
  challengeRoutes(app, ctx);
  siteverifyRoutes(app, ctx);
  verifyGatewayRoutes(app, ctx);
  sessionRoutes(app, ctx);
  adminRoutes(app, ctx);
  assetRoutes(app, ctx);
  healthRoutes(app, ctx);
  if (ctx.opts.testMode) testRoutes(app, ctx);
}

