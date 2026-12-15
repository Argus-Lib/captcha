/**
 * Configuration loader shared by node-server and tooling. Resolves globals and
 * sites from env + an optional JSON file, then merges site rows from SQLite
 * (DB wins per sitekey). Mirrors captcha-server/node-server/src/main.ts:loadConfig so the
 * server and rust-server agree on precedence:
 *   DB row  >  env/JSON site  >  single-site env defaults   (per sitekey)
 *   ARGUS_* env  >  JSON file                                 (for globals)
 */
import { readFileSync } from "node:fs";
import { SqliteStore } from "./store.js";
import type { SiteConfig } from "./types.js";

export interface GlobalConfig {
  masterKey: string;
  publicUrl: string;
  mode: "stateless" | "central" | "auto";
  redisUrl?: string;
  powBits: number;
  trustProxy: boolean | number;
  testMode: boolean;
  adminToken?: string;
  configDbPath?: string;
}

export interface LoadedConfig {
  globals: GlobalConfig;
  sites: Record<string, SiteConfig>;
  /** Open store for hot reload / live edits (undefined if no DB path). */
  store?: SqliteStore;
}

interface RawConfig {
  masterKey?: string;
  publicUrl?: string;
  mode?: GlobalConfig["mode"];
  redisUrl?: string;
  powBits?: number;
  trustProxy?: boolean | number;
  testMode?: boolean;
  sites?: Record<string, SiteConfig>;
}

type Env = Record<string, string | undefined>;

export function expandEnv(value: string, env: Env = process.env): string {
  return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_m, name) => env[name] ?? "");
}

/** Single-site bootstrap from ARGUS_SITEKEY / ARGUS_SITE_SECRET / … env vars. */
export function defaultSitesFromEnv(env: Env = process.env): Record<string, SiteConfig> {
  const sitekey = env.ARGUS_SITEKEY;
  const secret = env.ARGUS_SITE_SECRET;
  if (!sitekey || !secret) return {};
  return {
    [sitekey]: {
      kid: env.ARGUS_KID ?? "k_default",
      secret,
      allowedOrigins: (env.ARGUS_ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim()),
      challenges: ["behavior", "pow", "slider", "image"],
      tokenMode: (env.ARGUS_TOKEN_MODE as "signed" | "opaque" | undefined) ?? "signed",
    },
  };
}

function readJsonConfig(path: string, env: Env): RawConfig {
  const text = readFileSync(path, "utf8");
  return JSON.parse(expandEnv(text, env)) as RawConfig;
}

/**
 * Load globals + merged sites. Throws on missing masterKey or a site without a
 * secret. Opens the SQLite store when ARGUS_CONFIG_DB or ARGUS_ADMIN_TOKEN is
 * set (a DB is required to run the admin/config API).
 */
export async function loadConfig(env: Env = process.env): Promise<LoadedConfig> {
  const raw: RawConfig = env.ARGUS_CONFIG ? readJsonConfig(env.ARGUS_CONFIG, env) : {};

  const masterKey = env.ARGUS_MASTER_KEY ?? raw.masterKey;
  if (!masterKey) throw new Error("ARGUS_MASTER_KEY is required (32 bytes, base64url)");

  const bootstrap = raw.sites ?? defaultSitesFromEnv(env);
  const configDbPath = env.ARGUS_CONFIG_DB;
  const adminToken = env.ARGUS_ADMIN_TOKEN;

  const sites: Record<string, SiteConfig> = { ...bootstrap };
  let store: SqliteStore | undefined;
  if (configDbPath || adminToken) {
    store = await SqliteStore.open({ path: configDbPath ?? ":memory:" });
    Object.assign(sites, store.all());
  }

  if (Object.keys(sites).length === 0 && !adminToken) {
    throw new Error(
      "no sites configured (set ARGUS_CONFIG, ARGUS_SITE_* envs, or use /admin with ARGUS_ADMIN_TOKEN)",
    );
  }
  for (const [k, s] of Object.entries(sites)) {
    if (!s.secret) throw new Error(`site ${k} missing secret`);
  }

  const globals: GlobalConfig = {
    masterKey,
    publicUrl: env.ARGUS_PUBLIC_URL ?? raw.publicUrl ?? `http://localhost:${env.PORT ?? 8080}`,
    mode: (env.ARGUS_MODE as GlobalConfig["mode"]) ?? raw.mode ?? "auto",
    redisUrl: env.ARGUS_REDIS_URL ?? raw.redisUrl,
    powBits: raw.powBits ?? (env.ARGUS_POW_BITS ? Number(env.ARGUS_POW_BITS) : 20),
    trustProxy: raw.trustProxy ?? true,
    testMode: raw.testMode ?? env.ARGUS_TEST_MODE === "1",
    adminToken,
    configDbPath,
  };

  // Normalize stored sites into plain SiteConfig (strip StoredSite.updatedAt).
  for (const k of Object.keys(sites)) {
    const s = sites[k] as SiteConfig & { updatedAt?: number };
    if (s && "updatedAt" in s) sites[k] = stripBookkeeping(s);
  }

  return { globals, sites, store };
}

/** Strip the DB bookkeeping field so callers get plain SiteConfig. */
function stripBookkeeping(s: SiteConfig & { updatedAt?: number }): SiteConfig {
  const { updatedAt: _omit, ...rest } = s;
  return rest;
}
