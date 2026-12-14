import {
  ArgusError,
  b64urlEncode,
  newTelemetryKeypair,
  randomBytesN,
  sealAsset,
  sealTicket,
  sha256Bytes,
  signToken,
  verifyToken,
  type ChallengeTicket,
  type ChallengeType,
} from "@argus-lib/captcha-core";
import type { ArgusContext } from "../app.js";
import type { SiteConfig } from "../types.js";
import { REGISTRY, type InitContext } from "../challenges/registry.js";

/** Check an IPv4/IPv6 address against a CIDR-or-exact allow-list. */
export function ipAllowed(ip: string | undefined, allow: string[] | undefined): boolean {
  if (!allow || allow.length === 0) return true; // empty list = unrestricted
  if (!ip) return false;
  // normalize IPv4-mapped IPv6 (::ffff:1.2.3.4)
  const norm = ip.replace(/^::ffff:/i, "");
  for (const entry of allow) {
    const e = entry.trim();
    if (!e) continue;
    if (e === norm) return true;
    // IPv4 CIDR
    const cidr = e.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (cidr) {
      const bits = Number(cidr[2]);
      if (ipv4InCidr(norm, cidr[1] as string, bits)) return true;
    }
  }
  return false;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = (n << 8) | v;
  }
  return n >>> 0;
}
function ipv4InCidr(ip: string, base: string, bits: number): boolean {
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(base);
  if (a === null || b === null || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

export function getSite(ctx: ArgusContext, sitekey: unknown, ip?: string): SiteConfig {
  if (typeof sitekey !== "string") throw new ArgusError("ARGUS_INVALID_REQUEST", 400, false, "sitekey required");
  const site = ctx.opts.sites[sitekey];
  if (!site) throw new ArgusError("ARGUS_UNKNOWN_SITEKEY", 400, false, "unknown sitekey");
  if (site.disabled) throw new ArgusError("ARGUS_SITE_DISABLED", 403, false, "site disabled");
  // Backend-API IP allow-list (only enforced when an ip is supplied by the caller).
  if (ip !== undefined && !ipAllowed(ip, site.accessibleIps)) {
    throw new ArgusError("ARGUS_IP_NOT_ALLOWED", 403, false, "ip not allowed for this site");
  }
  return site;
}

/**
 * Enforce the per-site origin allow-list.
 *
 * The widget iframe is same-origin with the Argus service, so the HTTP `Origin`
 * header on its API calls is always the service's own origin — useless for
 * identifying the embedding site. Instead the widget reports the embedding
 * site's origin (from `document.referrer`) as `embedOrigin`. The browser sets
 * referrer and a site cannot make it claim another origin, so this is a reliable
 * (if not sole) signal.
 *
 * Policies per site.allowedOrigins:
 *   ["*"]              -> allow anything (dev / public widgets)
 *   explicit list      -> embedOrigin (or, for non-iframe clients, the request
 *                         Origin/Referer) must be in the list
 *   [] but serviceOrigin set -> only the service's own origin (CLI/mobile) allowed
 */
export function checkOrigin(
  site: SiteConfig,
  embedOrigin: string | undefined,
  reqOrigin: string | undefined,
  reqReferer: string | undefined,
  serviceOrigin: string,
): void {
  if (site.allowedOrigins.includes("*")) return;

  const claimed = embedOrigin ?? (reqReferer ? safeOrigin(reqReferer) : undefined) ?? reqOrigin;
  // Non-browser clients (mobile SDKs, server-to-server) may send no origin.
  if (!claimed) return;
  // The service's own origin is always trusted (widget served by us).
  if (claimed === serviceOrigin) return;
  if (site.allowedOrigins.includes(claimed)) return;

  throw new ArgusError("ARGUS_ORIGIN_NOT_ALLOWED", 403, false, "origin not allowed");
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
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

  // Per-challenge ephemeral ECDH keypair for encrypted telemetry: the private
  // key is sealed inside the ticket (client can't read it), the public key goes
  // to the client so it can ECIES-encrypt its trail+signals+fingerprint.
  const { privHex, pubB64 } = newTelemetryKeypair();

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
    tk: privHex,
  };
  const sealed = sealTicket(ctx.keys.masterKey, ticket);

  // Build asset URLs (asset token carries only the seed, never the answer).
  const payload = { ...result.payload };
  // Hand the client the telemetry public key + the format it must produce.
  payload.telemetry = { pub: pubB64, enc: "ecies-p256" };
  if (result.assetSeeds && result.assetSeeds.length > 0) {
    const [first, second] = result.assetSeeds;
    if (type === "slider") {
      const bg = sealAsset(ctx.keys.masterKey, { v: 1, sk: sitekey, ch: type, seed: first as string, w: Number(payload.width), h: Number(payload.height), variant: "bg", exp: now + ttl });
      const dim = Number(payload.pieceDim ?? (Number(payload.pieceSize ?? 52) + 2 * Number(payload.piecePad ?? 11)));
      const piece = sealAsset(ctx.keys.masterKey, { v: 1, sk: sitekey, ch: type, seed: second as string, w: dim, h: dim, variant: "piece", exp: now + ttl });
      payload.backgroundUrl = `${ctx.opts.publicUrl}/v1/asset/${bg}.png`;
      payload.pieceUrl = `${ctx.opts.publicUrl}/v1/asset/${piece}.png`;
    } else {
      const asset = sealAsset(ctx.keys.masterKey, { v: 1, sk: sitekey, ch: type, seed: first as string, w: Number(payload.width), h: Number(payload.height), variant: variant ?? "grid", exp: now + ttl });
      payload.assetUrl = `${ctx.opts.publicUrl}/v1/asset/${asset}.png`;
    }
  }

  return { ticket: sealed, type, payload, expiresAt: now + ttl };
}

/**
 * Mint a token after a successful server-side judge.
 *
 * - tokenMode "signed" (default): HMAC-signed token, verified OFFLINE by the site.
 * - tokenMode "opaque": a random one-time token stored server-side; verified
 *   ONLINE via /v1/siteverify which consumes it (single-use).
 */
export async function mintToken(
  ctx: ArgusContext,
  site: SiteConfig,
  sitekey: string,
  type: ChallengeType,
  risk: number,
  cdata?: string,
): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  // Token TTL is independent of ticket TTL: default 300s, capped at 900s.
  const tokenTtl = Math.min(900, Math.max(60, site.tokenTtlSec ?? 300));
  const exp = now + tokenTtl;
  const rs = Math.max(0, Math.min(100, Math.round(risk)));

  if (site.tokenMode === "opaque") {
    // Random unguessable token; the value stored is the claims blob siteverify reads.
    const token = `opt_${b64urlEncode(randomBytesN(32))}`;
    const stored = JSON.stringify({ sk: sitekey, ch: type, rs, iat: now, exp, cd: cdata ? cdata : undefined });
    await ctx.store.set(`argus:ot:${token}`, stored, tokenTtl);
    return { token, expiresAt: exp };
  }

  const token = signToken(
    {
      kid: site.kid,
      sk: sitekey,
      ch: type,
      mode: ctx.mode,
      iat: now,
      exp,
      jti: newJti(),
      rs,
      cd: cdata ? b64urlEncode(sha256Bytes(cdata)) : undefined,
    },
    site.secret,
  );
  return { token, expiresAt: exp };
}

export function verifyTokenForSite(
  token: string,
  site: SiteConfig,
  options: Parameters<typeof verifyToken>[2],
) {
  return verifyToken(token, site.secret, options);
}
