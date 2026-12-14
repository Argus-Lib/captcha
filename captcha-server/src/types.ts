import type { SiteConfig } from "./config/index.js";
import type { ChallengeType } from "@argus-lib/captcha-core";

// Site/provider configuration model lives in the shared package so the server,
// captcha-admin and the CLI agree on the schema. Re-exported here so existing
// imports (`import type { SiteConfig } from "../types.js"`) keep working.
export * from "./config/index.js";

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
