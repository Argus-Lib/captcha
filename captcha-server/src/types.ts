import type { ChallengeType } from "@argus-lib/captcha-core";

/** Which human-verification provider backs this site. */
export type ProviderKind =
  | "argus"
  | "turnstile"
  | "recaptcha"
  | "tencent"
  | "aliyun"
  | "douyin"
  | (string & {}); // third-party providers are extensible by name

/**
 * Per-provider credentials/options. Only the fields relevant to `provider` are
 * used. The public siteKey/appId is exposed to the widget (it is public by
 * design); secretKey stays on the server.
 */
export interface ProviderConfig {
  /** Public key for the widget (Turnstile sitekey, reCAPTCHA site key, Tencent appId, …). */
  siteKey?: string;
  /** Server-side secret (Turnstile secret, reCAPTCHA secret key, Tencent appSecret, …). */
  secretKey?: string;
  /** Extra provider-specific options (e.g. reCAPTCHA minScore, Tencent appId). */
  options?: Record<string, unknown>;
}

export interface SiteConfig {
  kid: string;
  /** 32-byte base64url secret (ars_live_* / ars_test_*). */
  secret: string;
  /** Challenge ticket TTL seconds (default 120, max 300). */
  ttlSec?: number;
  /** Issued token TTL seconds (default 300, max 900). */
  tokenTtlSec?: number;
  mode?: "stateless" | "central";
  /**
   * Token verification model:
   *  - "signed" (default): HMAC-signed token, the site backend verifies OFFLINE
   *    with its site `secret` (no call to the service).
   *  - "opaque": a random one-time token stored server-side; the site backend
   *    verifies it ONLINE by calling POST /v1/siteverify, which consumes it
   *    (single-use). Mirrors reCAPTCHA/Geetest online validation.
   */
  tokenMode?: "signed" | "opaque";
  /**
   * Which provider backs this site. Default "argus" (self-hosted). For a
   * third-party provider the unified /v1/verify gateway proxies to it.
   */
  provider?: ProviderKind;
  /** Provider credentials (public siteKey + server secretKey). */
  providerConfig?: ProviderConfig;
  /**
   * Optional IP allow-list for backend API calls to this site (`/v1/verify`,
   * `/v1/siteverify`, `/v1/session`). Empty = allow any IP. Supports exact IPv4/
   * IPv6 addresses and simple IPv4 CIDR (e.g. "10.0.0.0/8"). Configured in the
   * admin UI. The client widget/browser flow is NOT IP-restricted by this.
   */
  accessibleIps?: string[];
  allowedOrigins: string[];
  challenges: ChallengeType[];
  difficulty?: { powBits?: number; sliderTolerancePx?: number; imageTargets?: number };
  disabled?: boolean;
}

export interface RenderConfig {
  width?: number;
  height?: number;
}

export interface ArgusOptions {
  /** 32-byte master key, base64url. NEVER leaves the process. */
  masterKey: string;
  sites: Record<string, SiteConfig>;
  /** Absolute base URL for asset links, e.g. https://captcha.example.com */
  publicUrl: string;
  /** Override detected mode. */
  mode?: "stateless" | "central";
  redisUrl?: string;
  trustProxy?: boolean | number;
  render?: RenderConfig;
  /** Max PoW bits override (default 20). */
  powBits?: number;
  /** Expose /__test/solve helpers — ONLY for test environments. */
  testMode?: boolean;
  /** Serve the built-in demo page at "/" (default true when a site exists). */
  builtinDemo?: boolean;
  /**
   * A mutable site/provider config store (SQLite). When present, admin API edits
   * persist here and are merged into `sites` at boot.
   */
  // biome-ignore lint/suspicious/noExplicitAny: avoid a hard import cycle
  configDb?: any;
  /** HTTP header name / token guarding the /admin API. If unset, /admin is off. */
  adminToken?: string;
  logger?: boolean;
}

export interface StoredRisk {
  score: number;
  at: number;
}

export interface Store {
  /** Atomic increment with TTL; returns new value. */
  incr(key: string, ttlSec: number): Promise<number>;
  /** Set-if-not-exists with TTL; true if set (fresh), false if existed. */
  consume(key: string, ttlSec: number): Promise<boolean>;
  /** Read a value. */
  get(key: string): Promise<string | null>;
  /** Write a string value with TTL (used for one-time tokens). */
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** Atomically read-and-delete a value; returns the value if it existed, else null. */
  take(key: string): Promise<string | null>;
  /** Delete a key (used to reset failure counters on success). */
  del(key: string): Promise<void>;
  /** Record a risk score for a client (short history). */
  setRisk(clientId: string, score: number, ttlSec: number): Promise<void>;
  close(): Promise<void>;
}
