import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SqliteStore,
  toView,
  fromView,
  generateSiteCredentials,
  loadConfig,
  type SiteConfig,
} from "../src/config/index.js";

let dir: string;
let dbPath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "argus-cfg-"));
  dbPath = join(dir, "argus.sqlite");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const baseSite = (): SiteConfig => ({
  kid: "k_default",
  secret: "ars_test_0123456789abcdef0123456789abcd",
  allowedOrigins: ["*"],
  challenges: ["behavior", "pow", "slider", "image"],
  tokenMode: "signed",
});

describe("SqliteStore (shared config)", () => {
  it("round-trips full SiteConfig including ttl/mode/difficulty", async () => {
    const store = await SqliteStore.open({ path: dbPath });
    const site: SiteConfig = {
      ...baseSite(),
      ttlSec: 90,
      tokenTtlSec: 600,
      mode: "central",
      difficulty: { powBits: 18, sliderTolerancePx: 8 },
      accessibleIps: ["10.0.0.0/8", "203.0.113.7"],
      provider: "turnstile",
      providerConfig: { appId: "pk", appSecret: "sk", options: { minScore: 0.5 } },
    };
    store.upsert("ark_live_a", site);
    const got = store.get("ark_live_a");
    expect(got?.secret).toBe(site.secret);
    expect(got?.ttlSec).toBe(90);
    expect(got?.mode).toBe("central");
    expect(got?.difficulty).toEqual({ powBits: 18, sliderTolerancePx: 8 });
    expect(got?.providerConfig).toEqual({ appId: "pk", appSecret: "sk", options: { minScore: 0.5 } });
    store.close();
  });

  it("persists across reopen and reload picks up another instance's write", async () => {
    const s1 = await SqliteStore.open({ path: dbPath });
    s1.upsert("ark_x", baseSite());
    const s2 = await SqliteStore.open({ path: dbPath });
    expect(s2.get("ark_x")?.secret).toBe(baseSite().secret);
    s2.upsert("ark_x", { ...baseSite(), kid: "k_rotated" });
    s2.close();
    expect(await s1.reload()).toBe(true);
    expect(s1.get("ark_x")?.kid).toBe("k_rotated");
    s1.close();
  });
});

describe("SiteView mapping", () => {
  it("masks secrets in toView and keeps them when masked on round-trip", () => {
    const site: SiteConfig = {
      ...baseSite(),
      secret: "ars_live_ABCDEFGHIJKLMNOP_WXYZ1234",
      provider: "recaptcha",
      providerConfig: { appId: "site-key", appSecret: "recaptcha-secret-value" },
    };
    const view = toView("ark_live_r", site);
    expect(view.integration.siteSecret.startsWith("••••••")).toBe(true);
    expect((view.provider as { appSecret?: string }).appSecret?.startsWith("••••••")).toBe(true);
    const back = fromView(view, site);
    expect(back.secret).toBe(site.secret);
    expect(back.providerConfig?.appSecret).toBe("recaptcha-secret-value");
  });

  it("partial update omitting provider keeps third-party providerConfig", () => {
    const existing: SiteConfig = {
      ...baseSite(),
      provider: "turnstile",
      providerConfig: { appId: "pk", appSecret: "sk" },
    };
    const updated = fromView({ integration: { allowedOrigins: ["https://a.example"] } }, existing);
    expect(updated.provider).toBe("turnstile");
    expect(updated.providerConfig).toEqual({ appId: "pk", appSecret: "sk" });
  });

  it("explicit switch to argus drops providerConfig", () => {
    const existing: SiteConfig = { ...baseSite(), provider: "turnstile", providerConfig: { appId: "pk" } };
    expect(fromView({ provider: { kind: "argus" } }, existing).providerConfig).toBeUndefined();
  });

  it("generateSiteCredentials produces ark_live_/ars_live_", () => {
    const { siteKey, secret } = generateSiteCredentials();
    expect(siteKey.startsWith("ark_live_")).toBe(true);
    expect(secret.startsWith("ars_live_")).toBe(true);
  });
});

describe("loadConfig", () => {
  it("merges DB rows over env bootstrap (DB wins) and strips updatedAt", async () => {
    const store = await SqliteStore.open({ path: dbPath });
    store.upsert("ark_env", { ...baseSite(), secret: "ars_db_wins", kid: "k_db" });
    store.upsert("ark_only_db", baseSite());
    store.close();
    const loaded = await loadConfig({
      ARGUS_MASTER_KEY: "ASNFZ4mrze8BI0VniavN7w5cUYr6LwN9gUhykbpT1zo",
      ARGUS_SITEKEY: "ark_env",
      ARGUS_SITE_SECRET: "ars_env_loses",
      ARGUS_CONFIG_DB: dbPath,
    });
    try {
      expect(loaded.sites.ark_env?.secret).toBe("ars_db_wins");
      expect(loaded.sites.ark_only_db).not.toHaveProperty("updatedAt");
    } finally {
      loaded.store?.close();
    }
  });

  it("expands ${ENV} in ARGUS_CONFIG json and throws without masterKey", async () => {
    const cfgPath = join(dir, "config.json");
    writeFileSync(cfgPath, JSON.stringify({ masterKey: "${MK}", sites: { ark_x: { ...baseSite(), secret: "${SS}" } } }));
    const loaded = await loadConfig({ ARGUS_CONFIG: cfgPath, MK: "mk123", SS: "ss456" });
    expect(loaded.sites.ark_x?.secret).toBe("ss456");
    await expect(loadConfig({})).rejects.toThrow(/ARGUS_MASTER_KEY/);
  });
});
