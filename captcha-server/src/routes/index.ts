import type { FastifyInstance } from "fastify";
import type { ArgusContext } from "../app.js";
import { challengeRoutes } from "./challenge.js";
import { siteverifyRoutes } from "./siteverify.js";
import { assetRoutes } from "./asset.js";
import { healthRoutes } from "./health.js";
import { widgetRoutes, demoPageRoutes } from "./widget.js";
import { verifyGatewayRoutes } from "./gateway.js";
import { sessionRoutes } from "./sessions.js";
import { adminRoutes } from "./admin.js";
import { adminPageRoutes } from "./admin-page.js";
import { testRoutes } from "./test.js";

export async function registerRoutes(app: FastifyInstance, ctx: ArgusContext): Promise<void> {
  challengeRoutes(app, ctx);
  siteverifyRoutes(app, ctx);
  verifyGatewayRoutes(app, ctx);
  sessionRoutes(app, ctx);
  adminRoutes(app, ctx);
  adminPageRoutes(app, ctx);
  assetRoutes(app, ctx);
  widgetRoutes(app);
  healthRoutes(app, ctx);
  // Built-in single-service demo at "/" — enabled unless disabled, needs one site.
  const sites = Object.entries(ctx.opts.sites);
  const demoEnabled = ctx.opts.builtinDemo !== false;
  if (demoEnabled && sites.length > 0) {
    const [sitekey, site] = sites[0]!;
    demoPageRoutes(app, { sitekey, siteSecret: site.secret });
  }
  if (ctx.opts.testMode) testRoutes(app, ctx);
}
