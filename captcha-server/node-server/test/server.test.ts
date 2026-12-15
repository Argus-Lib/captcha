import { describe, expect, it, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { verifyToken } from "@argus-lib/captcha-core";
import { buildApp } from "../src/app.js";
import type { ArgusOptions } from "../src/types.js";

const SECRET = "ars_test_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c";
const SITEKEY = "ark_test_demo";
const opts: ArgusOptions = {
  masterKey: "ASNFZ4mrze8BI0VniavN7w5cUYr6LwN9gUhykbpT1zo",
  publicUrl: "http://localhost:8080",
  sites: {
    [SITEKEY]: {
      kid: "k_test",
      secret: SECRET,
      allowedOrigins: ["*"],
      challenges: ["pow", "slider", "image", "behavior"],
    },
  },
  testMode: true,
  logger: false,
  trustProxy: true,
  powBits: 10,
};

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp(opts);
  await app.ready();
});
afterAll(async () => {
  await app.close();
});

async function init(type: string, extra: Record<string, unknown> = {}) {
  const res = await app.inject({ method: "POST", url: "/v1/challenge/init", payload: { sitekey: SITEKEY, type, ...extra } });
  const body = res.json();
  // Ticket rides in the X-Argus-Ticket response header now.
  const ticket = res.headers["x-argus-ticket"] as string;
  return { status: res.statusCode, body: { ...body, ticket } };
}

async function solve(ticket: string) {
  const res = await app.inject({ method: "POST", url: "/__test/solve", payload: { sitekey: SITEKEY, ticket } });
  return res.json();
}

async function answer(ticket: string, type: string, ans: Record<string, unknown>, trail?: unknown[], signals?: Record<string, unknown>) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/challenge/answer",
    payload: { sitekey: SITEKEY, ticket, type, answer: ans, trail, signals },
  });
  return { status: res.statusCode, body: res.json() };
}

describe("full challenge flow", () => {
  it("pow: init -> solve -> answer -> token -> verify", async () => {
    const { body: initBody } = await init("pow");
    expect(initBody.ok).toBe(true);
    expect(initBody.ticket).toMatch(/^argus\.ch\.v1\./);
    expect(initBody.payload).not.toHaveProperty("nonce");

    const s = await solve(initBody.ticket);
    expect(s.answer.nonce).toBeTypeOf("number");

    const { body: ansBody } = await answer(initBody.ticket, "pow", s.answer, s.trail, s.signals);
    expect(ansBody.ok).toBe(true);
    expect(ansBody.token).toMatch(/^argus\.v1\./);

    const v = verifyToken(ansBody.token, SECRET, { sitekey: SITEKEY });
    expect(v.valid).toBe(true);
    if (v.valid) expect(v.claims.ch).toBe("pow");
  });

  it("slider: the answer x is NOT visible in init response", async () => {
    const { body } = await init("slider");
    const s = await solve(body.ticket);
    const serialized = JSON.stringify(body);
    expect(s.answer.x).toBeTypeOf("number");
    // the gap x must not appear as a standalone field
    expect(body.payload).not.toHaveProperty("x");
    expect(body.payload).not.toHaveProperty("gapX");
    // asset URLs contain only ciphertext (argus.as.v1....png)
    expect(body.payload.backgroundUrl).toMatch(/argus\.as\.v1\..+\.png$/);

    const { body: ansBody } = await answer(body.ticket, "slider", s.answer, s.trail, s.signals);
    expect(ansBody.ok).toBe(true);
    void serialized;
  });

  it("image grid: solve -> token with ch=image", async () => {
    const { body } = await init("image", { variant: "grid" });
    expect(body.payload.prompt).toBeTypeOf("string");
    const s = await solve(body.ticket);
    const { body: ansBody } = await answer(body.ticket, "image", s.answer, s.trail, s.signals);
    expect(ansBody.ok).toBe(true);
    if (ansBody.token) {
      const v = verifyToken(ansBody.token, SECRET);
      if (v.valid) expect(v.claims.ch).toBe("image");
    }
  });

  it("image text: wrong text fails with ANSWER_INCORRECT", async () => {
    const { body } = await init("image", { variant: "text" });
    const { body: ansBody } = await answer(body.ticket, "image", { text: "ZZZZZ" }, undefined, undefined);
    expect(ansBody.ok).toBe(false);
    expect(ansBody.error.code).toMatch(/ARGUS_ANSWER_INCORRECT|ARGUS_RISK_TOO_HIGH/);
  });

  it("behavior: human trail passes", async () => {
    const { body } = await init("behavior");
    const s = await solve(body.ticket);
    const { body: ansBody } = await answer(body.ticket, "behavior", {}, s.trail, s.signals);
    expect(ansBody.ok).toBe(true);
  });

  it("slider: wrong offset fails", async () => {
    const { body } = await init("slider");
    const s = await solve(body.ticket);
    const wrong = { x: (s.answer.x as number) + 200, y: s.answer.y as number };
    const { body: ansBody } = await answer(body.ticket, "slider", wrong, s.trail, s.signals);
    expect(ansBody.ok).toBe(false);
    expect(ansBody.error.code).toBe("ARGUS_ANSWER_INCORRECT");
  });

  it("slider: perfect offset but robot-fast trail escalates", async () => {
    const { body } = await init("slider");
    const s = await solve(body.ticket);
    const robotTrail = Array.from({ length: 6 }, (_, i) => ({ x: i * 40, y: 0, t: i * 10 }));
    const { body: ansBody } = await answer(body.ticket, "slider", s.answer, robotTrail, undefined);
    expect(ansBody.ok).toBe(false);
    expect(ansBody.error.code).toBe("ARGUS_RISK_TOO_HIGH");
  });
});

describe("negative: token integrity", () => {
  it("tampered token fails siteverify", async () => {
    const { body } = await init("pow");
    const s = await solve(body.ticket);
    const { body: ansBody } = await answer(body.ticket, "pow", s.answer, s.trail, s.signals);
    const token: string = ansBody.token;
    const tampered = token.slice(0, -2) + (token.slice(-2) === "AA" ? "BB" : "AA");
    const res = await app.inject({ method: "POST", url: "/v1/siteverify", payload: { secret: SECRET, response: tampered } });
    const sv = res.json();
    expect(sv.success).toBe(false);
    expect(sv.codes[0]).toBe("TOKEN_BAD_SIGNATURE");
  });

  it("valid token passes siteverify", async () => {
    const { body } = await init("pow");
    const s = await solve(body.ticket);
    const { body: ansBody } = await answer(body.ticket, "pow", s.answer, s.trail, s.signals);
    const res = await app.inject({ method: "POST", url: "/v1/siteverify", payload: { secret: SECRET, response: ansBody.token } });
    expect(res.json().success).toBe(true);
  });

  it("cross-site ticket is rejected", async () => {
    const { body } = await init("pow");
    const res = await app.inject({
      method: "POST",
      url: "/v1/challenge/answer",
      payload: { sitekey: "ark_test_other", ticket: body.ticket, type: "pow", answer: { nonce: 1 } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("ARGUS_UNKNOWN_SITEKEY");
  });
});

describe("asset route", () => {
  it("serves a PNG for slider background", async () => {
    const { body } = await init("slider");
    const url = new URL(body.payload.backgroundUrl as string);
    const res = await app.inject({ method: "GET", url: url.pathname });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.rawPayload.length).toBeGreaterThan(1000);
  });
  it("rejects a tampered asset token", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/asset/argus.as.v1.aaaa.bbbb.png" });
    expect(res.statusCode).toBe(404);
  });
});

describe("rate limiting / health", () => {
  it("healthz ok", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/healthz" });
    expect(res.json().ok).toBe(true);
  });
  it("unknown sitekey", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/challenge/init", payload: { sitekey: "ark_nope" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("ARGUS_UNKNOWN_SITEKEY");
  });
});

describe("opaque one-time token mode", () => {
  let oapp: FastifyInstance;
  const oOpts: ArgusOptions = {
    ...opts,
    sites: { [SITEKEY]: { ...opts.sites[SITEKEY]!, tokenMode: "opaque" } },
  };

  beforeAll(async () => {
    oapp = await buildApp(oOpts);
    await oapp.ready();
  });
  afterAll(async () => {
    await oapp.close();
  });

  async function getOpaqueToken(): Promise<string> {
    const r = await oapp.inject({ method: "POST", url: "/v1/challenge/init", headers: { origin: "http://localhost:8080" }, payload: { sitekey: SITEKEY, type: "pow" } });
    const ticket = r.headers["x-argus-ticket"] as string;
    const s = (await oapp.inject({ method: "POST", url: "/__test/solve", payload: { sitekey: SITEKEY, ticket, type: "pow" } })).json();
    const body: Record<string, unknown> = { sitekey: SITEKEY, type: "pow", answer: s.answer, trail: s.trail, signals: s.signals };
    const ans = await oapp.inject({ method: "POST", url: "/v1/challenge/answer", headers: { "x-argus-ticket": ticket }, payload: body });
    return ans.json().token as string;
  }

  it("issues an opt_ token", async () => {
    const token = await getOpaqueToken();
    expect(token.startsWith("opt_")).toBe(true);
  });

  it("siteverify consumes it once; second call fails", async () => {
    const token = await getOpaqueToken();
    const v1 = await oapp.inject({ method: "POST", url: "/v1/siteverify", payload: { secret: SECRET, response: token, sitekey: SITEKEY } });
    expect(v1.json().success).toBe(true);
    const v2 = await oapp.inject({ method: "POST", url: "/v1/siteverify", payload: { secret: SECRET, response: token, sitekey: SITEKEY } });
    expect(v2.json().success).toBe(false);
    expect(v2.json().codes[0]).toBe("TOKEN_INVALID_OR_USED");
  });

  it("rejects a forged opt_ token", async () => {
    const v = await oapp.inject({ method: "POST", url: "/v1/siteverify", payload: { secret: SECRET, response: "opt_forgedxxxxxxxx", sitekey: SITEKEY } });
    expect(v.json().success).toBe(false);
  });
});

describe("unified verify gateway", () => {
  it("lists providers including argus + third-party", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/providers" });
    const j = res.json();
    expect(j.providers).toContain("argus");
    expect(j.providers).toContain("turnstile");
    expect(j.providers).toContain("recaptcha");
  });

  it("/v1/verify validates a native signed token", async () => {
    const { body } = await init("pow");
    const s = await solve(body.ticket);
    const { body: ansBody } = await answer(body.ticket, "pow", s.answer, s.trail, s.signals);
    const res = await app.inject({ method: "POST", url: "/v1/verify", payload: { sitekey: SITEKEY, token: ansBody.token, secret: SECRET } });
    const j = res.json();
    expect(j.success).toBe(true);
    expect(j.provider).toBe("argus");
    expect(j.challenge).toBe("pow");
  });

  it("/v1/verify rejects a wrong gateway secret", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/verify", payload: { sitekey: SITEKEY, token: "argus.v1.x.y", secret: "ars_wrong" } });
    expect(res.statusCode).toBe(401);
  });

  it("/v1/providers/:sitekey reports self-hosted for argus", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/providers/${SITEKEY}` });
    expect(res.json().provider).toBe("argus");
    expect(res.json().selfHosted).toBe(true);
  });
});

describe("unified verify gateway — third-party provider proxy", () => {
  it("dispatches to a registered provider adapter (mock)", async () => {
    const { registerProvider } = await import("../src/providers/index.js");
    registerProvider({
      name: "mocktp",
      widget: () => ({ provider: "mocktp", siteKey: "pk", scriptUrl: "x", selfHosted: false }),
      verify: async (token: string) => ({ success: token === "good", provider: "mocktp", risk: 10 }),
    });
    const mapp = await buildApp({
      ...opts,
      sites: { [SITEKEY]: { ...opts.sites[SITEKEY]!, provider: "mocktp", providerConfig: { siteKey: "pk", secretKey: "sk" } } },
      testMode: true, logger: false,
    });
    await mapp.ready();
    const ok = await mapp.inject({ method: "POST", url: "/v1/verify", payload: { sitekey: SITEKEY, token: "good", secret: SECRET } });
    expect(ok.json().success).toBe(true);
    expect(ok.json().provider).toBe("mocktp");
    const bad = await mapp.inject({ method: "POST", url: "/v1/verify", payload: { sitekey: SITEKEY, token: "bad", secret: SECRET } });
    expect(bad.json().success).toBe(false);
    const prov = await mapp.inject({ method: "GET", url: `/v1/providers/${SITEKEY}` });
    expect(prov.json().provider).toBe("mocktp");
    expect(prov.json().selfHosted).toBe(false);
    await mapp.close();
  });
});

describe("session flow (backend opens → frontend completes → backend verifies)", () => {
  it("full session lifecycle with a native token", async () => {
    // 1) backend opens a session
    const s1 = await app.inject({ method: "POST", url: "/v1/session", payload: { sitekey: SITEKEY, secret: SECRET } });
    const sess = s1.json();
    expect(sess.ok).toBe(true);
    expect(sess.provider).toBe("argus");
    expect(sess.sessionId).toMatch(/^sess_/);
    const { sessionId, clientToken } = sess;

    // 2) frontend init (needs the client token)
    const sessInfo = await app.inject({ method: "GET", url: `/v1/session/${sessionId}?ct=${clientToken}` });
    expect(sessInfo.json().ok).toBe(true);
    expect(sessInfo.json().provider).toBe("argus");
    const bad = await app.inject({ method: "GET", url: `/v1/session/${sessionId}?ct=wrong` });
    expect(bad.statusCode).toBe(403);

    // 3) solve a challenge, complete the session
    const ci = await init("pow");
    const s = await solve(ci.body.ticket);
    const ans = await answer(ci.body.ticket, "pow", s.answer, s.trail, s.signals);
    const comp = await app.inject({ method: "POST", url: `/v1/session/${sessionId}/complete`, payload: { clientToken, token: ans.body.token } });
    expect(comp.json().success).toBe(true);

    // 4) backend verifies the session (one-time)
    const v1 = await app.inject({ method: "POST", url: `/v1/session/${sessionId}/verify`, payload: { secret: SECRET } });
    expect(v1.json().success).toBe(true);
    expect(v1.json().provider).toBe("argus");
    // second verify fails: consumed
    const v2 = await app.inject({ method: "POST", url: `/v1/session/${sessionId}/verify`, payload: { secret: SECRET } });
    expect(v2.json().success).toBe(false);
    expect(v2.json().codes[0]).toBe("SESSION_INVALID_OR_USED");
  });

  it("verify fails if session not completed", async () => {
    const sess = (await app.inject({ method: "POST", url: "/v1/session", payload: { sitekey: SITEKEY, secret: SECRET } })).json();
    const v = await app.inject({ method: "POST", url: `/v1/session/${sess.sessionId}/verify`, payload: { secret: SECRET } });
    expect(v.json().success).toBe(false);
    expect(v.json().codes[0]).toBe("SESSION_NOT_COMPLETED");
  });

  it("session creation requires the correct secret", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/session", payload: { sitekey: SITEKEY, secret: "wrong" } });
    expect(r.statusCode).toBe(401);
  });
});

describe("admin config API (SQLite-backed)", () => {
  it("admin disabled without token; auth works with token", async () => {
    const { SqliteStore } = await import("../src/config/index.js");
    const configDb = await SqliteStore.open({ path: ":memory:" });
    const aapp = await buildApp({ ...opts, configDb, adminToken: "tok123", testMode: true, logger: false });
    await aapp.ready();
    // no token → 401
    expect((await aapp.inject({ method: "GET", url: "/admin/api/sites" })).statusCode).toBe(401);
    // with token → 200
    const ok = await aapp.inject({ method: "GET", url: "/admin/api/sites", headers: { "x-argus-admin": "tok123" } });
    expect(ok.statusCode).toBe(200);
    await aapp.close();
  });

  it("creates a site that persists and is immediately usable", async () => {
    const { SqliteStore } = await import("../src/config/index.js");
    const configDb = await SqliteStore.open({ path: ":memory:" });
    const aapp = await buildApp({ ...opts, configDb, adminToken: "tok123", testMode: true, logger: false });
    await aapp.ready();
    const secret = "ars_test_admin_0123456789abcdef0123456789";
    const put = await aapp.inject({
      method: "PUT", url: "/admin/api/sites/ark_admin_new",
      headers: { "x-argus-admin": "tok123" },
      payload: {
        integration: { siteSecret: secret, allowedOrigins: ["http://localhost:8080"], challenges: ["pow"] },
        provider: { kind: "argus" },
      },
    });
    expect(put.json().ok).toBe(true);
    // persisted in DB (flat SiteConfig)
    expect(configDb.get("ark_admin_new")?.secret).toBe(secret);
    expect(configDb.get("ark_admin_new")?.challenges).toEqual(["pow"]);
    // grouped view with redacted secret
    const list = (await aapp.inject({ method: "GET", url: "/admin/api/sites", headers: { "x-argus-admin": "tok123" } })).json();
    const row = list.sites.find((s: { siteKey: string }) => s.siteKey === "ark_admin_new");
    expect(row.integration.siteSecret.startsWith("••")).toBe(true);
    expect(row.provider.kind).toBe("argus");
    // immediately usable for init
    const init2 = await aapp.inject({ method: "POST", url: "/v1/challenge/init", headers: { origin: "http://localhost:8080" }, payload: { sitekey: "ark_admin_new", type: "pow" } });
    expect(init2.statusCode).toBe(200);
    // delete
    const del = await aapp.inject({ method: "DELETE", url: "/admin/api/sites/ark_admin_new", headers: { "x-argus-admin": "tok123" } });
    expect(del.json().removed).toBe(true);
    expect(configDb.get("ark_admin_new")).toBeNull();
    await aapp.close();
  });

  it("partial update (omitting provider) preserves a third-party providerConfig", async () => {
    const { SqliteStore } = await import("../src/config/index.js");
    const configDb = await SqliteStore.open({ path: ":memory:" });
    const aapp = await buildApp({ ...opts, configDb, adminToken: "tok123", testMode: true, logger: false });
    await aapp.ready();
    const h = { "x-argus-admin": "tok123" };
    const put = await aapp.inject({
      method: "PUT", url: "/admin/api/sites/ark_tp",
      headers: h,
      payload: {
        integration: { siteSecret: "ars_test_tp_0123456789abcdef01234567" },
        provider: { kind: "turnstile", appId: "pk-public", appSecret: "sk-secret" },
      },
    });
    expect(put.json().ok).toBe(true);
    // Regenerate the secret WITHOUT mentioning `provider`.
    const rot = await aapp.inject({ method: "PUT", url: "/admin/api/sites/ark_tp", headers: h, payload: { regenerateSecret: true } });
    expect(rot.json().integration.siteSecret).toMatch(/^ars_live_/);
    const stored = configDb.get("ark_tp");
    expect(stored?.provider).toBe("turnstile");
    // credentials must survive the partial update (regression: was wiped before)
    expect(stored?.providerConfig?.appId).toBe("pk-public");
    expect(stored?.providerConfig?.appSecret).toBe("sk-secret");
    await aapp.close();
  });

  it("an explicit switch back to argus drops provider credentials", async () => {
    const { SqliteStore } = await import("../src/config/index.js");
    const configDb = await SqliteStore.open({ path: ":memory:" });
    const aapp = await buildApp({ ...opts, configDb, adminToken: "tok123", testMode: true, logger: false });
    await aapp.ready();
    const h = { "x-argus-admin": "tok123" };
    await aapp.inject({ method: "PUT", url: "/admin/api/sites/ark_tp2", headers: h,
      payload: { integration: { siteSecret: "ars_test_tp_0123456789abcdef01234567" }, provider: { kind: "turnstile", appId: "pk", appSecret: "sk" } } });
    await aapp.inject({ method: "PUT", url: "/admin/api/sites/ark_tp2", headers: h,
      payload: { provider: { kind: "argus" } } });
    expect(configDb.get("ark_tp2")?.providerConfig).toBeUndefined();
    await aapp.close();
  });
});

describe("per-site accessibleIps (backend API IP allow-list)", () => {
  it("ipAllowed CIDR + exact matching", async () => {
    const { ipAllowed } = await import("../src/routes/helpers.js");
    expect(ipAllowed("10.0.0.5", ["10.0.0.0/8"])).toBe(true);
    expect(ipAllowed("11.0.0.5", ["10.0.0.0/8"])).toBe(false);
    expect(ipAllowed("203.0.113.7", ["203.0.113.7"])).toBe(true);
    expect(ipAllowed("any", [])).toBe(true); // empty = unrestricted
    expect(ipAllowed("::ffff:10.1.2.3", ["10.0.0.0/8"])).toBe(true); // mapped v6
  });

  it("/v1/verify enforces accessibleIps", async () => {
    const ikey = "ark_ip_demo";
    const isecret = "ars_test_ip_0123456789abcdef0123456789";
    const iapp = await buildApp({
      ...opts,
      sites: { [ikey]: { kid: "k", secret: isecret, allowedOrigins: ["*"], challenges: ["pow"], accessibleIps: ["10.0.0.0/8"] } },
      testMode: true, logger: false,
    });
    await iapp.ready();
    // from a blocked IP → 401/403 (success:false)
    const blocked = await iapp.inject({ method: "POST", url: "/v1/verify", remoteAddress: "8.8.8.8", payload: { sitekey: ikey, token: "x", secret: isecret } });
    expect(blocked.json().success).toBe(false);
    // from an allowed IP → proceeds (token invalid but not IP-blocked)
    const allowed = await iapp.inject({ method: "POST", url: "/v1/verify", remoteAddress: "10.1.2.3", payload: { sitekey: ikey, token: "argus.v1.x.y", secret: isecret } });
    expect(allowed.json().codes).not.toContain("ARGUS_IP_NOT_ALLOWED");
    await iapp.close();
  });
});
