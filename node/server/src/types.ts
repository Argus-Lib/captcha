import type { ChallengeType } from "@argus-lib/captcha-core";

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
