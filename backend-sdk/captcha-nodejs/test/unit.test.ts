import { describe, expect, it } from "vitest";
import { sealTicket, openTicket, sealAsset, openAsset, deriveClientBindKey } from "../src/ticket.js";
import { signToken, verifyToken, verifyTokenAsync } from "../src/token.js";
import { randomBytesN, b64urlEncode, hmacSha256 } from "../src/crypto.js";
import { solvePow, checkPow } from "../src/pow.js";
import { defaultBehaviorScorer, decisionForScore, RuleBasedScorer } from "../src/scoring/behavior.js";
import type { ChallengeTicket } from "../src/types.js";

const masterKey = randomBytesN(32);
const secret = "ars_test_unit_0123456789abcdef";

function makeTicket(over: Partial<ChallengeTicket> = {}): ChallengeTicket {
  return {
    v: 1,
    sk: "ark_test_unit",
    ch: "slider",
    jti: b64urlEncode(randomBytesN(16)),
    iat: 1765600000,
    exp: 1765600120,
    risk: 0,
    attempts: 0,
    ans: { x: 182, tol: 6 },
    seed: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    ...over,
  };
}

describe("ticket roundtrip", () => {
  it("seal then open returns the same ticket", () => {
    const t = makeTicket();
    const sealed = sealTicket(masterKey, t);
    const opened = openTicket(masterKey, sealed, t.sk, t.ch);
    expect(opened).toEqual(t);
  });
  it("rejects cross-type open", () => {
    const sealed = sealTicket(masterKey, makeTicket());
    expect(() => openTicket(masterKey, sealed, "ark_test_unit", "pow")).toThrow();
  });
  it("does not leak the answer in the wire string", () => {
    const sealed = sealTicket(masterKey, makeTicket());
    expect(sealed).not.toContain("182");
  });
  it("asset roundtrip and sitekey binding", () => {
    const a = { v: 1 as const, sk: "ark_test_unit", ch: "slider" as const, seed: "abc", w: 320, h: 160, variant: "bg", exp: 1765600060 };
    const sealed = sealAsset(masterKey, a);
    expect(openAsset(masterKey, sealed, "ark_test_unit")).toEqual(a);
    expect(() => openAsset(masterKey, sealed, "ark_other")).toThrow();
  });
});

describe("token sign/verify", () => {
  const base = { kid: "k1", sk: "ark_test_unit", ch: "pow" as const, mode: "s" as const, iat: 1765600000, exp: 1765600300, jti: b64urlEncode(randomBytesN(16)), rs: 10 };

  it("roundtrips", () => {
    const tok = signToken(base, secret);
    const r = verifyToken(tok, secret, { now: 1765600100 });
    expect(r.valid).toBe(true);
  });
  it("rejects wrong secret", () => {
    const tok = signToken(base, secret);
    expect(verifyToken(tok, "ars_test_wrong").code).toBe("TOKEN_BAD_SIGNATURE");
  });
  it("honors kid map", () => {
    const tok = signToken(base, secret);
    const r = verifyToken(tok, "", { now: 1765600100, keys: { k1: secret } });
    expect(r.valid).toBe(true);
  });
  it("client binding", () => {
    const bindKey = deriveClientBindKey(masterKey);
    const cb = b64urlEncode(hmacSha256(bindKey, "client-42")).slice(0, 16);
    const tok = signToken({ ...base, cb }, secret);
    expect(verifyToken(tok, secret, { now: 1765600100, clientId: "client-42", clientBindKey: bindKey }).valid).toBe(true);
    expect(verifyToken(tok, secret, { now: 1765600100, clientId: "client-99", clientBindKey: bindKey }).code).toBe("TOKEN_CLIENT_MISMATCH");
  });
  it("replay store rejects second use", async () => {
    const seen = new Set<string>();
    const replayStore = { consume: (jti: string) => (seen.has(jti) ? false : (seen.add(jti), true)) };
    const tok = signToken(base, secret);
    expect((await verifyTokenAsync(tok, secret, { now: 1765600100, replayStore })).valid).toBe(true);
    const second = await verifyTokenAsync(tok, secret, { now: 1765600100, replayStore });
    expect(second.valid).toBe(false);
    if (!second.valid) expect(second.code).toBe("TOKEN_REPLAYED");
  });
});

describe("pow", () => {
  it("solve then check", () => {
    const challenge = "abc123def4567890";
    const nonce = solvePow(challenge, 12);
    expect(checkPow(challenge, 12, nonce)).toBe(true);
  });
});

describe("behavior scorer", () => {
  it("passes a human-like trail", () => {
    // Genuinely human: non-uniform speed (ease-in/out), vertical wobble, and
    // timing jitter — passes the anti-automation hard rejects.
    const trail = Array.from({ length: 24 }, (_, i) => {
      const f = i / 23;
      const ease = f * f * (3 - 2 * f);
      return {
        x: Math.round(120 * ease + (Math.sin(i * 1.7) * 2)),
        y: Math.round(60 * ease + Math.cos(i * 2.3) * 3),
        t: Math.round(i * 45 + Math.sin(i) * 12),
      };
    });
    const r = defaultBehaviorScorer.score({ trail, signals: { firstInteractionMs: 900, visibilityChanges: 0, keyEvents: 2, ua: "Mozilla/5.0 Desktop", touchSupport: false, devicePixelRatio: 2 } });
    expect(r.hardRejected).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(decisionForScore(r.score)).toBe("pass");
  });
  it("hard-rejects a too-fast trail", () => {
    const trail = Array.from({ length: 6 }, (_, i) => ({ x: i, y: 0, t: i * 10 }));
    const r = new RuleBasedScorer().score({ trail, signals: {} });
    expect(r.hardRejected).toBe(true);
  });
});

describe("anti-automation hard rejects", () => {
  it("rejects a constant-velocity straight line (scripted drag)", () => {
    const trail = Array.from({ length: 24 }, (_, i) => {
      const f = i / 20;
      return { x: Math.round(8 + 140 * f), y: Math.round(110 - 47 * f), t: i * 30 };
    });
    const r = defaultBehaviorScorer.score({ trail, signals: {} });
    expect(r.hardRejected).toBe(true);
  });

  it("rejects a constant-velocity line even with a dwell tail", () => {
    const t: { x: number; y: number; t: number }[] = [];
    for (let k = 0; k <= 20; k++) { const f = k / 20; t.push({ x: Math.round(8 + 140 * f), y: Math.round(110 - 47 * f), t: k * 30 }); }
    for (let k = 1; k <= 3; k++) t.push({ x: 148, y: 63, t: 600 + k * 80 });
    const r = defaultBehaviorScorer.score({ trail: t, signals: {} });
    expect(r.hardRejected).toBe(true);
  });

  it("accepts a jittered, variable-speed human drag", () => {
    const trail = Array.from({ length: 24 }, (_, i) => {
      const f = i / 23; const e = f * f * (3 - 2 * f);
      return { x: Math.round(8 + 140 * e + Math.sin(i * 1.7) * 2), y: Math.round(110 - 47 * e + Math.cos(i * 2.3) * 3), t: Math.round(i * 45 + Math.sin(i) * 12) };
    });
    const r = defaultBehaviorScorer.score({ trail, signals: { firstInteractionMs: 800, visibilityChanges: 0, keyEvents: 2, ua: "Mozilla/5.0 Desktop", touchSupport: false, devicePixelRatio: 2 } });
    expect(r.hardRejected).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(70);
  });
});
