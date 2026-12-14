/**
 * SQLite-backed site / provider configuration store (sql.js = WASM, zero native
 * build). The DB is loaded into memory at boot; the site/provider rows are merged
 * over the env/JSON bootstrap sites. Admin edits persist back to the .sqlite file.
 *
 * Table `sites`:
 *   sitekey TEXT PK, provider TEXT, secret TEXT, kid TEXT,
 *   allowed_origins TEXT (json), challenges TEXT (json),
 *   provider_site_key TEXT, provider_secret_key TEXT, provider_options TEXT (json),
 *   token_mode TEXT, disabled INTEGER, updated_at INTEGER
 */
import initSqlJs, { type Database } from "sql.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import type { SiteConfig } from "./types.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sites (
  sitekey TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'argus',
  secret TEXT NOT NULL,
  kid TEXT NOT NULL DEFAULT 'k_default',
  allowed_origins TEXT NOT NULL DEFAULT '["*"]',
  challenges TEXT NOT NULL DEFAULT '["behavior","pow","slider","image"]',
  provider_site_key TEXT,
  provider_secret_key TEXT,
  provider_options TEXT,
  accessible_ips TEXT,
  token_mode TEXT DEFAULT 'signed',
  disabled INTEGER DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
`;

export class ConfigDb {
  private constructor(
    private db: Database,
    private path: string | null,
  ) {
    this.db.run(SCHEMA);
  }

  /** Open a DB file (creates it) or an in-memory DB when path is null. */
  static async open(path: string | null): Promise<ConfigDb> {
    const SQL = await initSqlJs();
    let db: Database;
    if (path && existsSync(path)) {
      db = new SQL.Database(readFileSync(path));
    } else {
      db = new SQL.Database();
    }
    return new ConfigDb(db, path);
  }

  private persist(): void {
    if (!this.path) return;
    writeFileSync(this.path, Buffer.from(this.db.export()));
  }

  /** Convert all site rows to SiteConfig map (merged over bootstrap elsewhere). */
  all(): Record<string, SiteConfig> {
    const stmt = this.db.prepare("SELECT * FROM sites");
    const out: Record<string, SiteConfig> = {};
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as Record<string, unknown>;
        out[row.sitekey as string] = rowToSite(row);
      }
    } finally {
      stmt.free();
    }
    return out;
  }

  get(sitekey: string): SiteConfig | null {
    const stmt = this.db.prepare("SELECT * FROM sites WHERE sitekey = ?");
    try {
      stmt.bind([sitekey]);
      if (!stmt.step()) return null;
      return rowToSite(stmt.getAsObject() as Record<string, unknown>);
    } finally {
      stmt.free();
    }
  }

  /** Insert or replace a site. */
  upsert(sitekey: string, site: SiteConfig): void {
    const pc = site.providerConfig;
    this.db.run(
      `INSERT INTO sites (sitekey,provider,secret,kid,allowed_origins,challenges,
         provider_site_key,provider_secret_key,provider_options,accessible_ips,token_mode,disabled,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(sitekey) DO UPDATE SET
         provider=excluded.provider, secret=excluded.secret, kid=excluded.kid,
         allowed_origins=excluded.allowed_origins, challenges=excluded.challenges,
         provider_site_key=excluded.provider_site_key, provider_secret_key=excluded.provider_secret_key, provider_options=excluded.provider_options,
         accessible_ips=excluded.accessible_ips, token_mode=excluded.token_mode,
         disabled=excluded.disabled, updated_at=excluded.updated_at`,
      [
        sitekey,
        site.provider ?? "argus",
        site.secret,
        site.kid,
        JSON.stringify(site.allowedOrigins ?? ["*"]),
        JSON.stringify(site.challenges ?? ["behavior", "pow", "slider", "image"]),
        pc?.siteKey ?? null,
        pc?.secretKey ?? null,
        pc?.options ? JSON.stringify(pc.options) : null,
        JSON.stringify(site.accessibleIps ?? []),
        site.tokenMode ?? "signed",
        site.disabled ? 1 : 0,
        Math.floor(Date.now() / 1000),
      ],
    );
    this.persist();
  }

  delete(sitekey: string): boolean {
    this.db.run("DELETE FROM sites WHERE sitekey = ?", [sitekey]);
    const changed = this.db.getRowsModified() > 0;
    this.persist();
    return changed;
  }

  close(): void {
    this.db.close();
  }
}

function parseJson<T>(v: unknown, fallback: T): T {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

function rowToSite(row: Record<string, unknown>): SiteConfig {
  const provider = (row.provider as string) || "argus";
  const site: SiteConfig = {
    kid: (row.kid as string) || "k_default",
    secret: row.secret as string,
    provider,
    allowedOrigins: parseJson<string[]>(row.allowed_origins, ["*"]),
    challenges: parseJson<SiteConfig["challenges"]>(row.challenges, ["behavior", "pow", "slider", "image"]),
    tokenMode: ((row.token_mode as string) as "signed" | "opaque") || "signed",
    disabled: Number(row.disabled) === 1,
    accessibleIps: parseJson<string[]>(row.accessible_ips, []),
  };
  const siteKey = row.provider_site_key as string | null;
  const secretKey = row.provider_secret_key as string | null;
  if (siteKey || secretKey || row.provider_options) {
    site.providerConfig = {
      siteKey: siteKey ?? undefined,
      secretKey: secretKey ?? undefined,
      options: parseJson<Record<string, unknown> | undefined>(row.provider_options, undefined),
    };
  }
  return site;
}
