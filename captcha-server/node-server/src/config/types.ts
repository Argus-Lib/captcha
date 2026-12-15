/**
 * Canonical Argus site configuration model. Shared by node-server, captcha-admin
 * and the CLI; mirrored field-for-field by rust-server. The SQLite `sites`
 * table (see schema.sql) persists a superset of these fields.
 */

/** Challenge kinds a site may enable. */
export type ChallengeType = "behavior" | "pow" | "slider" | "image";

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
 * used. The public appId is exposed to the widget (public by design); appSecret
 * stays on the server.
 */
export interface ProviderConfig {
  /** Public app id for the widget (Turnstile sitekey, reCAPTCHA site key, Tencent appId, …). */
  appId?: string;
  /** Server-side secret (Turnstile secret, reCAPTCHA secret key, Tencent appSecret, …). */
  appSecret?: string;
  /** Extra provider-specific options (e.g. reCAPTCHA minScore, Tencent secretId). */
  options?: Record<string, unknown>;
}

export interface SiteDifficulty {
  powBits?: number;
  sliderTolerancePx?: number;
  imageTargets?: number;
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
   *  - "signed" (default): HMAC-signed token, the site backend verifies OFFLINE.
   *  - "opaque": a random one-time token stored server-side; verified ONLINE.
   */
  tokenMode?: "signed" | "opaque";
  /** Provider backing this site. Default "argus" (self-hosted). */
  provider?: ProviderKind;
  /** Provider credentials (public appId + server appSecret). */
  providerConfig?: ProviderConfig;
  /**
   * Optional IP allow-list for backend API calls to this site. Empty = any.
   * Supports exact IPv4/IPv6 and simple IPv4 CIDR.
   */
  accessibleIps?: string[];
  allowedOrigins: string[];
  challenges: ChallengeType[];
  difficulty?: SiteDifficulty;
  disabled?: boolean;
}

/**
 * Admin-facing grouped site view — EXPLICITLY SEPARATES the two credential sets:
 *   integration: your frontend/backend ⇄ captcha-server
 *   provider:    captcha-server ⇄ third-party vendor (null for native)
 * Secrets are masked in responses; empty/masked input keeps the stored value.
 */
export interface SiteView {
  siteKey: string;
  integration: {
    siteSecret: string;
    kid: string;
    tokenMode: "signed" | "opaque";
    allowedOrigins: string[];
    accessibleIps: string[];
    /** Argus challenge set (ignored for third-party providers). */
    challenges: string[];
    /** Ticket TTL seconds (optional override). */
    ttlSec?: number;
    /** Token TTL seconds (optional override). */
    tokenTtlSec?: number;
    disabled: boolean;
  };
  provider:
    | { kind: "argus" }
    | { kind: string; appId?: string; appSecret?: string; options?: Record<string, unknown> };
}
