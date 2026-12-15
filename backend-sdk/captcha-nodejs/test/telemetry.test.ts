import { describe, expect, it } from "vitest";
import { newTelemetryKeypair, sealTelemetry, openTelemetry } from "../src/telemetry.js";

describe("encrypted telemetry (ECIES)", () => {
  it("roundtrips a bundle with trail + signals + fingerprint", () => {
    const { privHex, pubB64 } = newTelemetryKeypair();
    const bundle = {
      trail: [{ x: 0, y: 0, t: 0 }, { x: 10, y: 5, t: 20 }],
      signals: { visibilityChanges: 0, keyEvents: 2, firstInteractionMs: 700, devicePixelRatio: 2, touchSupport: false, ua: "UA" },
      fingerprint: { hash: "deadbeef", ua: "UA", canvas: "cafe", webgl: "Apple M1" },
      ts: 1700000000,
    };
    const collect = sealTelemetry(pubB64, bundle);
    expect(collect.startsWith("argus.tm.v1.")).toBe(true);
    const opened = openTelemetry(privHex, collect);
    expect(opened).toEqual(bundle);
  });

  it("fails with the wrong server key", () => {
    const a = newTelemetryKeypair();
    const b = newTelemetryKeypair();
    const collect = sealTelemetry(a.pubB64, { ts: 1 });
    expect(() => openTelemetry(b.privHex, collect)).toThrow();
  });

  it("fails on tampered ciphertext (GCM auth)", () => {
    const { privHex, pubB64 } = newTelemetryKeypair();
    const collect = sealTelemetry(pubB64, { ts: 1 });
    const tampered = collect.slice(0, -4) + (collect.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
    expect(() => openTelemetry(privHex, tampered)).toThrow();
  });

  it("produces a fresh ciphertext each call (ephemeral keys)", () => {
    const { pubB64 } = newTelemetryKeypair();
    const a = sealTelemetry(pubB64, { ts: 1 });
    const b = sealTelemetry(pubB64, { ts: 1 });
    expect(a === b).toBe(false);
  });
});

import { fingerprintRisk } from "../src/scoring/behavior.js";

describe("fingerprint consistency risk", () => {
  it("clean desktop fingerprint -> no risk", () => {
    const r = fingerprintRisk({ ua: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", webgl: "Apple M1", hardwareConcurrency: 8, languages: ["en"], touchSupport: false, webdriver: false });
    expect(r.risk).toBe(0);
  });
  it("webdriver + software webgl -> high risk", () => {
    const r = fingerprintRisk({ ua: "Mozilla/5.0", webdriver: true, webgl: "Google SwiftShader" });
    expect(r.risk).toBeGreaterThanOrEqual(50);
    expect(r.reasons).toContain("fp_webdriver");
    expect(r.reasons).toContain("fp_software_webgl");
  });
  it("mobile UA with desktop platform -> flagged", () => {
    const r = fingerprintRisk({ ua: "Mozilla/5.0 iPhone", platform: "Win32", webgl: "Intel", touchSupport: true });
    expect(r.reasons).toContain("fp_ua_platform_mismatch");
  });
  it("undefined fingerprint -> no risk", () => {
    expect(fingerprintRisk(undefined).risk).toBe(0);
  });
});
