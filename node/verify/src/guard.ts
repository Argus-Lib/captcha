import { verifyToken } from "@argus-lib/captcha-core";

/** Token-verification model. */
export type TokenMode = "signed" | "opaque";

export interface GuardOptions {
  /** Public sitekey this service protects. */
  sitekey: string;
  /** Site secret — used for "signed" (offline) tokens. */
  secret?: string;
  /** "signed" (offline HMAC, default) or "opaque" (online consume via siteverify). */
  mode?: TokenMode;
  /** For "opaque": the Argus service base URL to call /v1/siteverify. */
  verifyUrl?: string;
  /**
   * Request header carrying the token. The frontend SDK sends it automatically.
   * Default: "x-argus-token".
   */
  header?: string;
  /**
   * Route patterns to guard (method + path). If omitted, EVERY request is
   * guarded. Supports "*" wildcard. Examples: ["POST /api/submit", "/login*"].
   */
  routes?: string[];
  /**
   * Route patterns to ALWAYS skip (e.g. health checks). Takes precedence.
   */
  skip?: string[];
  /** Clock skew seconds for signed tokens (default 60). */
  skewSec?: number;
  /** Reject tokens whose risk score exceeds this (0–100). Optional. */
  maxRisk?: number;
  /** Max token age (seconds) to reject very old tokens even within exp. Optional. */
  maxAgeSec?: number;
  /** Custom hook after a successful verification (e.g. logging). */
  onVerified?: (req: GuardRequest, claims: GuardClaims) => void | Promise<void>;
  /** Custom hook on failure — return a custom response. */
  onDenied?: (req: GuardRequest, code: string) => { status: number; body: unknown } | undefined;
}

export interface GuardClaims {
  challenge?: string;
  risk?: number;
  issuedAt?: number;
  expiresAt?: number;
  jti?: string;
  [k: string]: unknown;
}

/** Minimal duck-typed request/response (works with Express, Connect, raw http). */
export interface GuardRequest {
  method?: string;
  url?: string;
  path?: string;
  originalUrl?: string;
  headers?: Record<string, string | string[] | undefined>;
  // biome-ignore lint/suspicious/noExplicitAny: augmented by caller
  argus?: { claims: GuardClaims } | undefined;
  [k: string]: unknown;
}

interface MinimalRes {
  statusCode: number;
  setHeader?(k: string, v: string): void;
  end?(body?: string): void;
}

/** Match a config route pattern like "POST /api/*" or "/login" against a request. */
export function matchRoute(pattern: string, method: string, path: string): boolean {
  const parts = pattern.trim().split(/\s+/);
  let m = "*";
  let p = pattern.trim();
  if (parts.length === 2) {
    m = parts[0]!.toUpperCase();
    p = parts[1]!;
  }
  if (m !== "*" && m !== method.toUpperCase()) return false;
  if (p === "*" || p === "/*") return true;
  // Convert glob "*" to regex, escape rest.
  const re = new RegExp(
    "^" +
      p
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*") +
      (p.endsWith("*") ? "" : "$"),
  );
  return re.test(path);
}

export interface Guard {
  /** Express/Connect/raw-http middleware. */
  middleware: (req: GuardRequest, res: MinimalRes, next: (err?: unknown) => void) => void;
  /** Verify a bare token string (for manual use). */
  verify: (token: string) => Promise<GuardClaims>;
  /** Should this request be guarded? */
  applies: (method: string, path: string) => boolean;
}

/**
 * Build a guard (middleware + helpers). The frontend SDK puts the token in the
 * configured header; this reads it, checks only the configured routes, verifies
 * (signed offline / opaque online) and blocks with 403 on failure. On success it
 * attaches `req.argus.claims`. Zero changes to your business handlers.
 */
export function argusGuard(options: GuardOptions): Guard {
  const header = (options.header ?? "x-argus-token").toLowerCase();
  const mode = options.mode ?? "signed";
  if (mode === "signed" && !options.secret) throw new Error("argusGuard: secret required for signed mode");
  if (mode === "opaque" && !options.verifyUrl) throw new Error("argusGuard: verifyUrl required for opaque mode");

  const skip = options.skip ?? [];

  const applies = (method: string, path: string): boolean => {
    if (skip.some((s) => matchRoute(s, method, path))) return false;
    if (!options.routes || options.routes.length === 0) return true; // guard everything
    return options.routes.some((r) => matchRoute(r, method, path));
  };

  const deny = (req: GuardRequest, code: string) => {
    if (options.onDenied) {
      const custom = options.onDenied(req, code);
      if (custom) return custom;
    }
    return { status: 403, body: { ok: false, error: "captcha_required", code } };
  };

  const verify = async (token: string): Promise<GuardClaims> => {
    if (mode === "opaque" || token.startsWith("opt_")) {
      const res = await fetch(new URL("/v1/siteverify", options.verifyUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret: options.secret, response: token, sitekey: options.sitekey }),
      });
      const j = (await res.json()) as {
        success: boolean;
        codes?: string[];
        challenge?: string;
        risk?: number;
        issuedAt?: number;
        expiresAt?: number;
      };
      if (!j.success) throw new GuardError(j.codes?.join(",") ?? "TOKEN_INVALID");
      enforcePolicy(j.risk, j.issuedAt);
      return { challenge: j.challenge, risk: j.risk, issuedAt: j.issuedAt, expiresAt: j.expiresAt };
    }

    // signed (offline)
    const r = verifyToken(token, options.secret!, { sitekey: options.sitekey, skewSec: options.skewSec });
    if (!r.valid) throw new GuardError(r.code);
    enforcePolicy(r.claims.rs, r.claims.iat);
    return {
      challenge: r.claims.ch,
      risk: r.claims.rs,
      issuedAt: r.claims.iat,
      expiresAt: r.claims.exp,
      jti: r.claims.jti,
    };
  };

  const enforcePolicy = (risk?: number, issuedAt?: number) => {
    if (typeof options.maxRisk === "number" && (risk ?? 0) > options.maxRisk) {
      throw new GuardError("RISK_TOO_HIGH");
    }
    if (typeof options.maxAgeSec === "number" && issuedAt) {
      const now = Math.floor(Date.now() / 1000);
      if (now - issuedAt > options.maxAgeSec) throw new GuardError("TOKEN_STALE");
    }
  };

  const middleware = (req: GuardRequest, res: MinimalRes, next: (err?: unknown) => void): void => {
    const method = (req.method ?? "GET").toUpperCase();
    const path = req.path ?? (req.url ?? "").split("?")[0]!;
    if (!applies(method, path)) return next();

    const raw = req.headers?.[header];
    const token = Array.isArray(raw) ? raw[0] : raw;
    if (!token) {
      const d = deny(req, "TOKEN_MISSING");
      res.statusCode = d.status;
      res.setHeader?.("content-type", "application/json");
      res.end?.(JSON.stringify(d.body));
      return;
    }

    verify(token)
      .then((claims) => {
        if (options.onVerified) void options.onVerified(req, claims);
        req.argus = { claims };
        next();
      })
      .catch((e: unknown) => {
        const code = e instanceof GuardError ? e.code : "VERIFY_ERROR";
        const d = deny(req, code);
        res.statusCode = d.status;
        res.setHeader?.("content-type", "application/json");
        res.end?.(JSON.stringify(d.body));
      });
  };

  return { middleware, verify, applies };
}

export class GuardError extends Error {
  constructor(public code: string) {
    super(code);
    this.name = "GuardError";
  }
}
