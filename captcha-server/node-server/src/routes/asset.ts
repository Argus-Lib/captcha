import { ArgusError, openAsset } from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";
import { renderSlider } from "../render/slider-scene.js";
import { renderGrid, renderText } from "../render/icon-grid-scene.js";

/**
 * GET /v1/asset/:token.png — the token contains ONLY the encrypted seed.
 * The image is a pure function of the seed, so no coordinates appear in the URL.
 */
export function assetRoutes(app: import("fastify").FastifyInstance, ctx: ArgusContext) {
  app.get("/v1/asset/:token.png", async (req, reply) => {
    const params = req.params as { token: string };
    try {
      const sitekey = guessSitekeyFromAsset(params.token, ctx) ?? (req.query as { sk?: string })?.sk;
      if (!sitekey) throw new ArgusError("ARGUS_ASSET_INVALID", 404, false, "no sitekey");
      const asset = openAsset(ctx.keys.masterKey, params.token, sitekey);
      const now = Math.floor(Date.now() / 1000);
      if (now > asset.exp) throw new ArgusError("ARGUS_ASSET_INVALID", 404, false, "expired");

      let png: Buffer;
      if (asset.variant === "piece") {
        png = renderSlider(asset.seed).piecePng;
      } else if (asset.ch === "slider") {
        png = renderSlider(asset.seed).backgroundPng;
      } else if (asset.variant === "text") {
        png = renderText(asset.seed).png;
      } else {
        png = renderGrid(asset.seed).png;
      }

      return reply
        .header("Content-Type", "image/png")
        .header("Cache-Control", `private, max-age=${Math.max(0, asset.exp - now)}`)
        .header("X-Content-Type-Options", "nosniff")
        .send(png);
    } catch {
      return reply.code(404).send({ ok: false, error: { code: "ARGUS_ASSET_INVALID", message: "invalid asset" } });
    }
  });
}

/**
 * The asset token's AAD binds a sitekey, but the URL has no sitekey. We embed
 * the sitekey inside the asset plaintext, so try every configured site.
 */
function guessSitekeyFromAsset(token: string, ctx: ArgusContext): string | undefined {
  for (const sitekey of Object.keys(ctx.opts.sites)) {
    try {
      openAsset(ctx.keys.masterKey, token, sitekey);
      return sitekey;
    } catch {
      // try next
    }
  }
  return undefined;
}
