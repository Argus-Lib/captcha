import type { TokenErrorCode } from "./errors.js";

export type ChallengeType = "pow" | "slider" | "image" | "behavior";
export type ChallengeMode = "s" | "c";

/** Verified token claims (see spec/token.md). */
export interface TokenClaims {
  v: 1;
  iss: "argus";
  kid: string;
  sk: string;
  ch: ChallengeType;
  mode: ChallengeMode;
  iat: number;
  exp: number;
  jti: string;
  cd?: string;
  cb?: string;
  rs: number;
}

export interface VerifyOptions {
  /** Current Unix seconds. Defaults to `Math.floor(Date.now()/1000)`. */
  now?: number;
  /** Allowed clock skew seconds. Default 60. */
  skewSec?: number;
  /** Expected sitekey (TOKEN_WRONG_SITEKEY if mismatch). */
  sitekey?: string;
  /** Bind to site data: token `cd` must equal b64url(sha256(cdata)). */
  cdata?: string;
  /** Client id; if set and `clientBindKey` given, verifies `cb`. */
  clientId?: string;
  /** HKDF-derived client-bind key (32 bytes) for `cb` verification. */
  clientBindKey?: Uint8Array;
  /** kid -> secret map for key rotation. Overrides the single `secret`. */
  keys?: Record<string, string>;
  /** Optional replay store; consume(jti, ttlSec) must return true if fresh. */
  replayStore?: ReplayStore;
}

export interface ReplayStore {
  /** Return true if this jti was NOT seen before (and mark it); false if already consumed. */
  consume(jti: string, ttlSec: number): Promise<boolean> | boolean;
}

/** Challenge ticket plaintext (see spec/ticket.md). */
export interface ChallengeTicket {
  v: 1;
  sk: string;
  ch: ChallengeType;
  jti: string;
  iat: number;
  exp: number;
  risk: number;
  attempts: number;
  ans: Record<string, unknown>;
  seed: string;
  /**
   * Ephemeral ECDH private key (P-256, hex) for decrypting the encrypted
   * telemetry bundle for this challenge. Sealed inside the ticket (client can't
   * read it); the matching public key is handed to the client. Optional — only
   * present when encrypted telemetry is enabled.
   */
  tk?: string;
}

/** Signals collected client-side and sent (encrypted) to the server. */
export interface ClientSignals {
  visibilityChanges: number;
  keyEvents: number;
  firstInteractionMs: number;
  devicePixelRatio: number;
  touchSupport: boolean;
  ua: string;
  webdriver?: boolean;
}

/** Device/environment fingerprint (self-hosted, no vendor dependency). */
export interface DeviceFingerprint {
  /** Coarse environment-consistency hash (hex). */
  hash: string;
  ua: string;
  platform?: string;
  languages?: string[];
  hardwareConcurrency?: number;
  deviceMemory?: number;
  devicePixelRatio?: number;
  touchSupport?: boolean;
  webdriver?: boolean;
  timezone?: string;
  /** Canvas render hash (hex) — differs across render stacks / headless. */
  canvas?: string;
  /** WebGL vendor/renderer string (e.g. "SwiftShader" = headless tell). */
  webgl?: string;
  /** AudioContext fingerprint hash (hex). */
  audio?: string;
}

/** The bundle the client seals (ECIES) and sends as `telemetry`. */
export interface TelemetryBundle {
  trail?: Array<{ x: number; y: number; t: number }>;
  signals?: Partial<ClientSignals>;
  fingerprint?: Partial<DeviceFingerprint>;
  /** Client timestamp for skew/bot checks. */
  ts?: number;
}

/** Asset token plaintext (see spec/ticket.md). */
export interface AssetTicket {
  v: 1;
  sk: string;
  ch: ChallengeType;
  seed: string;
  w: number;
  h: number;
  variant: string;
  exp: number;
}

export type { TokenErrorCode };
