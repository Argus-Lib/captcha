import {
  ArgusError,
  b64urlEncode,
  randomBytesN,
  sealAsset,
  sealTicket,
  sha256Bytes,
  signToken,
  verifyToken,
  type ChallengeTicket,
  type ChallengeType,
} from "@argus-captcha/core";
import type { ArgusContext } from "../app.js";
import type { SiteConfig } from "../types.js";
import { REGISTRY, type InitContext } from "../challenges/registry.js";

export function getSite(ctx: ArgusContext, sitekey: unknown): SiteConfig {
  if (typeof sitekey !== "string") throw new ArgusError("ARGUS_INVALID_REQUEST", 400, false, "sitekey required");
  const site = ctx.opts.sites[sitekey];
  if (!site) throw new ArgusError("ARGUS_UNKNOWN_SITEKEY", 400, false, "unknown sitekey");
  if (site.disabled) throw new ArgusError("ARGUS_SITE_DISABLED", 403, false, "site disabled");
  return site;
}

export function checkOrigin(site: SiteConfig, origin: string | undefined, referer: string | undefined): void {
  if (site.allowedOrigins.includes("*")) return;
  const candidates = [origin, referer ? new URL(referer).origin : undefined].filter(Boolean) as string[];
  if (candidates.length === 0) return; // some native clients send none
  const ok = candidates.some((c) => site.allowedOrigins.includes(c));
  if (!ok) throw new ArgusError("ARGUS_ORIGIN_NOT_ALLOWED", 403, false, "origin not allowed");
}

export function newSeed(): string {
  return Buffer.from(randomBytesN(16)).toString("hex");
}

export function newJti(): string {
  return b64urlEncode(randomBytesN(16));
}

export function resolveAutoType(site: SiteConfig, requested: string): ChallengeType {
  if (requested === "auto") {
    return site.challenges.includes("behavior") ? "behavior" : (site.challenges[0] ?? "pow");
  }
  if (!site.challenges.includes(requested as ChallengeType)) {
    throw new ArgusError("ARGUS_CHALLENGE_TYPE_NOT_ALLOWED", 400, false, `challenge ${requested} not allowed`);
  }
  return requested as ChallengeType;
}

export interface BuiltChallenge {
  ticket: string;
  type: ChallengeType;
  payload: Record<string, unknown>;
  expiresAt: number;
}

/** Build a fresh challenge: seal the answer into a ticket, return public payload. */
export function buildChallenge(
  ctx: ArgusContext,
  site: SiteConfig,
  sitekey: string,
  type: ChallengeType,
  variant: "grid" | "text" | undefined,
  risk: number,
): BuiltChallenge {
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.min(300, site.ttlSec ?? ctx.opts.sites[sitekey]?.ttlSec ?? 120);
  const seed = newSeed();
  const initCtx: InitContext = {
    type,
    variant,
    sitekey,
    site,
    seed,
    risk,
    now,
    ticketExp: now + ttl,
    powBits: ctx.opts.powBits ?? 20,
  };
  const handler = REGISTRY[type];
  const result = handler.init(initCtx);

  const ticket: ChallengeTicket = {
    v: 1,
    sk: sitekey,
    ch: type,
    jti: newJti(),
    iat: now,
    exp: now + ttl,
    risk,
    attempts: 0,
    ans: result.ans,
    seed,
  };
  const sealed = sealTicket(ctx.keys.masterKey, ticket);

  // Build asset URLs (asset token carries only the seed, never the answer).
  const payload = { ...result.payload };
  if (result.assetSeeds && result.assetSeeds.length > 0) {
    const [first, second] = result.assetSeeds;
    if (type === "slider") {
      const bg = sealAsset(ctx.keys.masterKey, { v: 1, sk: sitekey, ch: type, seed: first as string, w: Number(payload.width), h: Number(payload.height), variant: "bg", exp: now + ttl });
      const piece = sealAsset(ctx.keys.masterKey, { v: 1, sk: sitekey, ch: type, seed: second as string, w: Number(payload.pieceSize ?? 48) + 8, h: Number(payload.pieceSize ?? 48) + 8, variant: "piece", exp: now + ttl });
      payload.backgroundUrl = `${ctx.opts.publicUrl}/v1/asset/${bg}.png`;
      payload.pieceUrl = `${ctx.opts.publicUrl}/v1/asset/${piece}.png`;
    } else {
      const asset = sealAsset(ctx.keys.masterKey, { v: 1, sk: sitekey, ch: type, seed: first as string, w: Number(payload.width), h: Number(payload.height), variant: variant ?? "grid", exp: now + ttl });
      payload.assetUrl = `${ctx.opts.publicUrl}/v1/asset/${asset}.png`;
    }
  }

  return { ticket: sealed, type, payload, expiresAt: now + ttl };
}

/** Mint a signed token after a successful server-side judge. */
export function mintToken(
  ctx: ArgusContext,
  site: SiteConfig,
  sitekey: string,
  type: ChallengeType,
  risk: number,
  cdata?: string,
): { token: string; expiresAt: number } {
  const now = Math.floor(Date.now() / 1000);
  // Token TTL is independent of ticket TTL: default 300s, capped at 900s.
  const tokenTtl = Math.min(900, Math.max(60, site.tokenTtlSec ?? 300));
  const token = signToken(
    {
      kid: site.kid,
      sk: sitekey,
      ch: type,
      mode: ctx.mode,
      iat: now,
      exp: now + tokenTtl,
      jti: newJti(),
      rs: Math.max(0, Math.min(100, Math.round(risk))),
      cd: cdata ? b64urlEncode(sha256Bytes(cdata)) : undefined,
    },
    site.secret,
  );
  return { token, expiresAt: now + tokenTtl };
}

export function verifyTokenForSite(
  token: string,
  site: SiteConfig,
  options: Parameters<typeof verifyToken>[2],
) {
  return verifyToken(token, site.secret, options);
}
