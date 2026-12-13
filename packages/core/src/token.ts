import { b64urlDecode, b64urlEncode, fromUtf8, hmacSha256, sha256Bytes, timingSafeEqual, utf8 } from "./crypto.js";
import type { TokenClaims, TokenErrorCode } from "./types.js";
import type { VerifyOptions } from "./types.js";

const PREFIX = "argus.v1";

export interface SignInput {
  kid: string;
  sk: string;
  ch: TokenClaims["ch"];
  mode: TokenClaims["mode"];
  iat: number;
  exp: number;
  jti: string;
  rs: number;
  cd?: string;
  cb?: string;
}

/** Canonical claim object with fixed key order (see spec/token.md). */
function canonicalClaims(input: SignInput): TokenClaims {
  const c: TokenClaims = {
    v: 1,
    iss: "argus",
    kid: input.kid,
    sk: input.sk,
    ch: input.ch,
    mode: input.mode,
    iat: input.iat,
    exp: input.exp,
    jti: input.jti,
    rs: input.rs,
  };
  // Optional claims appended after required ones to keep deterministic ordering.
  if (input.cd !== undefined) c.cd = input.cd;
  if (input.cb !== undefined) c.cb = input.cb;
  return c;
}

export function signToken(input: SignInput, secret: string): string {
  const payload = JSON.stringify(canonicalClaims(input));
  const payloadB64 = b64urlEncode(utf8(payload));
  const sig = hmacSha256(secret, `${PREFIX}.${payloadB64}`);
  return `${PREFIX}.${payloadB64}.${b64urlEncode(sig)}`;
}

const fail = (code: TokenErrorCode) => ({ valid: false as const, code });

export function verifyToken(
  token: string,
  secretOrOptions: string | (VerifyOptions & { secret?: string }),
  optsIn: VerifyOptions = {},
): import("./errors.js").VerifyResult {
  const opts: VerifyOptions =
    typeof secretOrOptions === "string" ? optsIn : { ...secretOrOptions, ...optsIn };
  const singleSecret = typeof secretOrOptions === "string" ? secretOrOptions : secretOrOptions.secret;

  // 1. structure — `argus.v1.<payload_b64>.<sig_b64>` => 4 dot-separated segments
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "argus" || parts[1] !== "v1") return fail("TOKEN_MALFORMED");
  const payloadB64 = parts[2] as string;
  const sigB64 = parts[3] as string;

  // 2. signature (constant-time). Select secret by kid if a key map is supplied.
  let secret: string | undefined;
  if (opts.keys && Object.keys(opts.keys).length > 0) {
    let kid: unknown;
    try {
      kid = (JSON.parse(fromUtf8(b64urlDecode(payloadB64))) as { kid?: unknown }).kid;
    } catch {
      return fail("TOKEN_MALFORMED");
    }
    if (typeof kid !== "string" || !(kid in opts.keys)) return fail("TOKEN_UNKNOWN_KID");
    secret = opts.keys[kid];
  } else {
    secret = singleSecret;
  }
  if (!secret) return fail("TOKEN_MALFORMED");

  let sig: Uint8Array;
  try {
    sig = b64urlDecode(sigB64);
  } catch {
    return fail("TOKEN_MALFORMED");
  }
  const expected = hmacSha256(secret, `${PREFIX}.${payloadB64}`);
  if (!timingSafeEqual(sig, expected)) return fail("TOKEN_BAD_SIGNATURE");

  // 3. parse (after signature — never trust unverified bytes)
  let claims: TokenClaims;
  try {
    claims = JSON.parse(fromUtf8(b64urlDecode(payloadB64))) as TokenClaims;
  } catch {
    return fail("TOKEN_MALFORMED");
  }

  // 4. claim validity
  if (
    claims.v !== 1 ||
    claims.iss !== "argus" ||
    typeof claims.sk !== "string" ||
    !Number.isInteger(claims.iat) ||
    !Number.isInteger(claims.exp) ||
    !Number.isInteger(claims.rs)
  ) {
    return fail("TOKEN_MALFORMED");
  }

  // 5. time window
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const skew = opts.skewSec ?? 60;
  if (now > claims.exp + skew) return fail("TOKEN_EXPIRED");
  if (now + skew < claims.iat) return fail("TOKEN_NOT_YET_VALID");

  // 6. sitekey
  if (opts.sitekey !== undefined && claims.sk !== opts.sitekey) return fail("TOKEN_WRONG_SITEKEY");

  // 7. cdata binding
  if (opts.cdata !== undefined) {
    const expectedCd = b64urlEncode(sha256Bytes(opts.cdata));
    if (!claims.cd || !timingSafeEqual(utf8(claims.cd), utf8(expectedCd))) {
      return fail("TOKEN_CDATA_MISMATCH");
    }
  }

  // 8. client binding
  if (opts.clientId !== undefined && opts.clientBindKey) {
    const expectedCb = b64urlEncode(hmacSha256(opts.clientBindKey, opts.clientId)).slice(0, 16);
    if (!claims.cb || !timingSafeEqual(utf8(claims.cb), utf8(expectedCb))) {
      return fail("TOKEN_CLIENT_MISMATCH");
    }
  }

  return { valid: true, claims };
}

/**
 * Async variant that also enforces the replay store (step 9). Offline SDKs that
 * have no replay store should call the sync `verifyToken`.
 */
export async function verifyTokenAsync(
  token: string,
  secretOrOptions: string | (VerifyOptions & { secret?: string }),
  optsIn: VerifyOptions = {},
): Promise<import("./errors.js").VerifyResult> {
  const opts: VerifyOptions =
    typeof secretOrOptions === "string" ? optsIn : { ...secretOrOptions, ...optsIn };
  const result = verifyToken(token, secretOrOptions, optsIn);
  if (!result.valid || !opts.replayStore) return result;

  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(1, result.claims.exp - now + (opts.skewSec ?? 60));
  try {
    const fresh = await opts.replayStore.consume(result.claims.jti, ttl);
    if (!fresh) return { valid: false, code: "TOKEN_REPLAYED" };
  } catch {
    return { valid: false, code: "TOKEN_REPLAY_STORE_ERROR" };
  }
  return result;
}
