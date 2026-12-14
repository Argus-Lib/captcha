import { readFileSync } from "node:fs";
import { buildApp } from "./app.js";
import { ConfigDb } from "./configdb.js";
import type { ArgusOptions, SiteConfig } from "./types.js";

interface RawConfig {
  masterKey?: string;
  publicUrl?: string;
  mode?: "stateless" | "central";
  redisUrl?: string;
  powBits?: number;
  trustProxy?: boolean | number;
  testMode?: boolean;
  sites?: Record<string, SiteConfig>;
}

function expandEnv(value: string): string {
  return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_m, name) => process.env[name] ?? "");
}

async function loadConfig(): Promise<ArgusOptions> {
  const configPath = process.env.ARGUS_CONFIG;
  let raw: RawConfig = {};
  if (configPath) {
    const text = readFileSync(configPath, "utf8");
    raw = JSON.parse(expandEnv(text)) as RawConfig;
  }

  const masterKey = process.env.ARGUS_MASTER_KEY ?? raw.masterKey;
  if (!masterKey) throw new Error("ARGUS_MASTER_KEY is required (32 bytes, base64url)");

  // Bootstrap sites from env/JSON, then MERGE in SQLite-persisted sites (DB wins).
  const bootstrap = raw.sites ?? defaultSitesFromEnv();
  const configDbPath = process.env.ARGUS_CONFIG_DB; // e.g. /data/argus.sqlite
  const adminToken = process.env.ARGUS_ADMIN_TOKEN;
  let configDb: ConfigDb | undefined;
  const sites: Record<string, SiteConfig> = { ...bootstrap };
  if (configDbPath || adminToken) {
    configDb = await ConfigDb.open(configDbPath ?? null);
    const dbSites = configDb.all();
    Object.assign(sites, dbSites);
  }
  // Allow boot with only a DB (no env/JSON sites).
  if (Object.keys(sites).length === 0 && !adminToken) {
    throw new Error("no sites configured (set ARGUS_CONFIG, ARGUS_SITE_* envs, or use /admin with ARGUS_ADMIN_TOKEN)");
  }
  for (const [k, s] of Object.entries(sites)) {
    if (!s.secret) throw new Error(`site ${k} missing secret`);
  }

  const publicUrl = process.env.ARGUS_PUBLIC_URL ?? raw.publicUrl ?? `http://localhost:${process.env.PORT ?? 8080}`;

  return {
    masterKey,
    sites,
    publicUrl,
    mode: (process.env.ARGUS_MODE as ArgusOptions["mode"]) ?? raw.mode ?? ("auto" as never),
    redisUrl: process.env.ARGUS_REDIS_URL ?? raw.redisUrl,
    powBits: raw.powBits ?? (process.env.ARGUS_POW_BITS ? Number(process.env.ARGUS_POW_BITS) : 20),
    trustProxy: raw.trustProxy ?? true,
    testMode: raw.testMode ?? process.env.ARGUS_TEST_MODE === "1",
    builtinDemo: process.env.ARGUS_BUILTIN_DEMO !== "0",
    configDb,
    adminToken,
    logger: true,
  };
}

/**
 * Minimal single-site env bootstrap:
 *   ARGUS_SITEKEY, ARGUS_SITE_SECRET, ARGUS_KID, ARGUS_ALLOWED_ORIGINS (comma)
 */
function defaultSitesFromEnv(): Record<string, SiteConfig> {
  const sitekey = process.env.ARGUS_SITEKEY;
  const secret = process.env.ARGUS_SITE_SECRET;
  if (!sitekey || !secret) return {};
  return {
    [sitekey]: {
      kid: process.env.ARGUS_KID ?? "k_default",
      secret,
      allowedOrigins: (process.env.ARGUS_ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim()),
      challenges: ["behavior", "pow", "slider", "image"],
      tokenMode: (process.env.ARGUS_TOKEN_MODE as "signed" | "opaque" | undefined) ?? "signed",
    },
  };
}

async function main() {
  const opts = await loadConfig();
  const app = await buildApp(opts);
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? "0.0.0.0";
  await app.listen({ port, host });
  app.log.info(`Argus listening on http://${host}:${port} (mode=${app.argus.mode})`);
}

main().catch((err) => {
  // biome-ignore lint/suspicious/noConsole: bootstrap failure
  console.error("fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
