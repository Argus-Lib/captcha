import { describe, expect, it } from "vitest";
import { signToken, b64urlEncode, randomBytesN } from "@argus-lib/captcha-core";
import { argusGuard, matchRoute } from "../src/guard.js";

const SECRET = "ars_test_verify_0123456789abcdef";
const SITEKEY = "ark_test_verify";
const now = Math.floor(Date.now() / 1000);
function validToken() {
  return signToken({ kid: "k1", sk: SITEKEY, ch: "pow", mode: "s", iat: now, exp: now + 300, jti: b64urlEncode(randomBytesN(16)), rs: 5 }, SECRET);
}

describe("matchRoute", () => {
  it("matches method+path", () => {
    expect(matchRoute("POST /api/*", "POST", "/api/submit")).toBe(true);
    expect(matchRoute("POST /api/*", "GET", "/api/submit")).toBe(false);
    expect(matchRoute("/login", "POST", "/login")).toBe(true);
    expect(matchRoute("/login", "POST", "/login/x")).toBe(false);
    expect(matchRoute("*", "GET", "/anything")).toBe(true);
  });
});

describe("argusGuard middleware (signed/offline)", () => {
  function mkReq(over: Record<string, unknown>) {
    return { method: "POST", url: "/api/submit", path: "/api/submit", headers: {}, ...over } as Parameters<ReturnType<typeof argusGuard>["middleware"]>[0];
  }
  function mkRes() {
    const r = { statusCode: 200, headers: {} as Record<string, string>, body: "" };
    return Object.assign(r, {
      setHeader(k: string, v: string) { r.headers[k] = v; },
      end(b: string) { r.body = b; },
    });
  }

  it("guards configured routes only", async () => {
    const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, routes: ["POST /api/*"] });
    expect(g.applies("POST", "/api/submit")).toBe(true);
    expect(g.applies("GET", "/health")).toBe(false);
  });

  it("skips configured routes", () => {
    const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, routes: ["*"], skip: ["/health*"] });
    expect(g.applies("GET", "/healthz")).toBe(false);
    expect(g.applies("POST", "/api/x")).toBe(true);
  });

  it("blocks when token missing (403)", () => {
    const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, routes: ["POST /api/*"] });
    const res = mkRes();
    let nextCalled = false;
    g.middleware(mkReq({}), res, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(403);
  });

  it("passes a valid token in the header and attaches claims", async () => {
    const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, routes: ["POST /api/*"] });
    const req = mkReq({ headers: { "x-argus-token": validToken() } });
    const res = mkRes();
    await new Promise<void>((resolve) => {
      g.middleware(req, res, () => resolve());
    });
    expect((req as { argus?: { claims: { challenge?: string } } }).argus?.claims.challenge).toBe("pow");
  });

  it("rejects a tampered token", async () => {
    const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, routes: ["POST /api/*"] });
    const bad = validToken().slice(0, -3) + "zzz";
    const req = mkReq({ headers: { "x-argus-token": bad } });
    const res = mkRes();
    await new Promise<void>((resolve) => {
      g.middleware(req, res, () => resolve());
      setTimeout(resolve, 20);
    });
    expect(res.statusCode).toBe(403);
  });

  it("uses a custom header name", async () => {
    const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, header: "X-My-Captcha", routes: ["*"] });
    const req = mkReq({ headers: { "x-my-captcha": validToken() } });
    const res = mkRes();
    let ok = false;
    await new Promise<void>((resolve) => {
      g.middleware(req, res, () => { ok = true; resolve(); });
    });
    expect(ok).toBe(true);
  });
});

describe("argusGuard opaque mode (online consume)", () => {
  it("calls siteverify and returns claims", async () => {
    const orig = globalThis.fetch;
    let called = "";
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      called = String(url);
      const b = JSON.parse(init.body);
      return { json: async () => ({ success: true, challenge: "slider", risk: 12, expiresAt: 999 }) } as Response;
    }) as typeof fetch;
    try {
      const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, mode: "opaque", verifyUrl: "http://argus.local" });
      const claims = await g.verify("opt_abc123");
      expect(called).toContain("/v1/siteverify");
      expect(claims.challenge).toBe("slider");
      expect(claims.risk).toBe(12);
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("rejects when siteverify says invalid", async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = (async () => ({ json: async () => ({ success: false, codes: ["TOKEN_INVALID_OR_USED"] }) }) as Response) as typeof fetch;
    try {
      const g = argusGuard({ sitekey: SITEKEY, secret: SECRET, mode: "opaque", verifyUrl: "http://argus.local" });
      await expect(g.verify("opt_dead")).rejects.toThrow();
    } finally {
      globalThis.fetch = orig;
    }
  });
});
