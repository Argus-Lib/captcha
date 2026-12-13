import type { FastifyInstance } from "fastify";
import type { ArgusContext } from "../app.js";
import { challengeRoutes } from "./challenge.js";
import { siteverifyRoutes } from "./siteverify.js";
import { assetRoutes } from "./asset.js";
import { healthRoutes } from "./health.js";
import { widgetRoutes } from "./widget.js";
import { testRoutes } from "./test.js";

export async function registerRoutes(app: FastifyInstance, ctx: ArgusContext): Promise<void> {
  challengeRoutes(app, ctx);
  siteverifyRoutes(app, ctx);
  assetRoutes(app, ctx);
  widgetRoutes(app);
  healthRoutes(app, ctx);
  if (ctx.opts.testMode) testRoutes(app, ctx);
}
