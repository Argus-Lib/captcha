import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
/**
 * SQLite-backed site configuration store.
 *
 * Implementation notes:
 *  - Backed by `sql.js` (SQLite compiled to WASM): no native addon to build and
 *    no Node flag, which keeps install portable. The DB lives in a real .sqlite
 *    file shared by node-server, rust-server (rusqlite), captcha-admin and the CLI.
 *  - Writes are atomic: the in-memory DB is exported and written to a temp file,
 *    then renamed over the target. Readers in other processes therefore always
 *    see a complete database (last-writer-wins per the whole file — writes are
 *    infrequent config edits).
 *  - The server polls `updated_at` and calls reload() so it picks up edits made
 *    by other processes without a restart (see reload.ts).
 *
 * The table/columns are defined in schema.sql and mirrored by backend-sdk/captcha-rust.
 */
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type { SiteConfig } from "./types.js";

// schema.sql is copied next to the compiled chunks. Resolve it robustly whether
// this module is loaded from dist/, dist/config/, or src/config/ (tsx/tests).
function loadSchema(): string {
  const candidates = [
    new URL("./schema.sql", import.meta.url),
    new URL("./config/schema.sql", import.meta.url),
    new URL("../config/schema.sql", import.meta.url),
  ];
  for (const u of candidates) {
    const p = fileURLToPath(u);
    if (existsSync(p)) return readFileSync(p, "utf8");
  }
  throw new Error("schema.sql not found for captcha config store");
}

const SCHEMA = loadSchema();

let sqlJsPromise: Promise<SqlJsStatic> | null = null;
function sqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) sqlJsPromise = initSqlJs();
  return sqlJsPromise;
}

export interface SqliteStoreOptions {
  /** Path to the .sqlite file (":memory:" for an ephemeral store). */
  path: string;
  /** Create the file + schema if missing (default true for tooling). */
  create?: boolean;
}

/** SiteConfig as stored/returned by the DB, plus the row's bookkeeping timestamp. */
export type StoredSite = SiteConfig & { updatedAt: number };

export class SqliteStore {
  private db: Database;
  private readonly SQL: SqlJsStatic;
  private readonly path: string;
  private diskStamp = 0;

  private constructor(SQL: SqlJsStatic, db: Database, path: string) {
    this.SQL = SQL;
    this.db = db;
    this.path = path;
  }

  /** Open a DB file (creating it + schema when missing unless create:false). */
  static async open(opts: SqliteStoreOptions): Promise<SqliteStore> {
    const SQL = await sqlJs();
    let db: Database;
    if (opts.path !== ":memory:" && existsSync(opts.path)) {
      db = new SQL.Database(readFileSync(opts.path));
    } else {
      if (opts.path !== ":memory:") mkdirSync(dirname(opts.path), { recursive: true });
      db = new SQL.Database();
    }
    const store = new SqliteStore(SQL, db, opts.path);
    if (opts.create !== false) {
      store.db.run(SCHEMA);
    }
    store.diskStamp = store.onDiskStamp();
    if (opts.create !== false && opts.path !== ":memory:" && !existsSync(opts.path))
      store.persist();
    return store;
  }

  /** Apply schema (idempotent). Persists when file-backed. */
  migrate(): void {
    this.db.run(SCHEMA);
    this.persist();
  }

  all(): Record<string, StoredSite> {
    const stmt = this.db.prepare("SELECT * FROM sites");
    const out: Record<string, StoredSite> = {};
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject();
        out[row.sitekey as string] = rowToSite(row);
      }
    } finally {
      stmt.free();
    }
    return out;
  }

  get(sitekey: string): StoredSite | null {
    const stmt = this.db.prepare("SELECT * FROM sites WHERE sitekey = ?");
    try {
      stmt.bind([sitekey]);
      return stmt.step() ? rowToSite(stmt.getAsObject()) : null;
    } finally {
      stmt.free();
    }
  }

  has(sitekey: string): boolean {
    const stmt = this.db.prepare("SELECT 1 FROM sites WHERE sitekey = ?");
    try {
      stmt.bind([sitekey]);
      return stmt.step();
    } finally {
      stmt.free();
    }
  }

  /** Insert or replace a site. Returns the committed updated_at (unix seconds). */
  upsert(sitekey: string, site: SiteConfig): number {
    const pc = site.providerConfig;
    const updatedAt = Math.floor(Date.now() / 1000);
    this.db.run(
      `INSERT INTO sites (sitekey,provider,secret,kid,allowed_origins,challenges,
         provider_app_id,provider_app_secret,provider_options,accessible_ips,token_mode,
         ttl_sec,token_ttl_sec,mode,difficulty,disabled,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(sitekey) DO UPDATE SET
         provider=excluded.provider, secret=excluded.secret, kid=excluded.kid,
         allowed_origins=excluded.allowed_origins, challenges=excluded.challenges,
         provider_app_id=excluded.provider_app_id, provider_app_secret=excluded.provider_app_secret,
         provider_options=excluded.provider_options, accessible_ips=excluded.accessible_ips,
         token_mode=excluded.token_mode, ttl_sec=excluded.ttl_sec, token_ttl_sec=excluded.token_ttl_sec,
         mode=excluded.mode, difficulty=excluded.difficulty, disabled=excluded.disabled,
         updated_at=excluded.updated_at`,
      [
        sitekey,
        site.provider ?? "argus",
        site.secret,
        site.kid,
        JSON.stringify(site.allowedOrigins ?? ["*"]),
        JSON.stringify(site.challenges ?? ["behavior", "pow", "slider", "image"]),
        pc?.appId ?? null,
        pc?.appSecret ?? null,
        pc?.options ? JSON.stringify(pc.options) : null,
        JSON.stringify(site.accessibleIps ?? []),
        site.tokenMode ?? "signed",
        site.ttlSec ?? null,
        site.tokenTtlSec ?? null,
        site.mode ?? null,
        site.difficulty ? JSON.stringify(site.difficulty) : null,
        site.disabled ? 1 : 0,
        updatedAt,
      ],
    );
    this.persist();
    return updatedAt;
  }

  delete(sitekey: string): boolean {
    this.db.run("DELETE FROM sites WHERE sitekey = ?", [sitekey]);
    const changed = this.db.getRowsModified() > 0;
    this.persist();
    return changed;
  }

  /** Max(updated_at) across all rows — cheap change-detection for hot reload. */
  maxUpdatedAt(): number {
    const stmt = this.db.prepare("SELECT MAX(updated_at) AS m FROM sites");
    try {
      if (!stmt.step()) return 0;
      return Number(stmt.getAsObject().m ?? 0);
    } finally {
      stmt.free();
    }
  }

  /**
   * Re-open the DB from disk if another process changed the file. Returns true
   * when the in-memory copy was replaced. Safe to call on every poll tick.
   */
  async reload(): Promise<boolean> {
    if (this.path === ":memory:" || !existsSync(this.path)) return false;
    const stamp = this.onDiskStamp();
    if (stamp <= this.diskStamp) return false;
    const bytes = readFileSync(this.path);
    this.db.close();
    this.db = new this.SQL.Database(bytes);
    this.diskStamp = stamp;
    return true;
  }

  close(): void {
    this.db.close();
  }

  get location(): string {
    return this.path;
  }

  /** File mtime + size as a coarse change stamp (cheap; no DB read). */
  onDiskStamp(): number {
    if (this.path === ":memory:" || !existsSync(this.path)) return 0;
    const { mtimeMs, size } = statSync(this.path);
    return Math.floor(mtimeMs) * 1_000_000 + size;
  }

  private persist(): void {
    if (this.path === ":memory:") return;
    const data = this.db.export();
    const tmp = `${this.path}.tmp-${process.pid}`;
    writeFileSync(tmp, data);
    renameSync(tmp, this.path);
    this.diskStamp = this.onDiskStamp();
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

function rowToSite(row: Record<string, unknown>): StoredSite {
  const site: SiteConfig = {
    kid: (row.kid as string) || "k_default",
    secret: row.secret as string,
    provider: ((row.provider as string) || "argus") as SiteConfig["provider"],
    allowedOrigins: parseJson<string[]>(row.allowed_origins, ["*"]),
    challenges: parseJson<SiteConfig["challenges"]>(row.challenges, [
      "behavior",
      "pow",
      "slider",
      "image",
    ]),
    tokenMode: (row.token_mode as string as "signed" | "opaque") || "signed",
    disabled: Number(row.disabled) === 1,
    accessibleIps: parseJson<string[]>(row.accessible_ips, []),
  };
  if (row.ttl_sec != null) site.ttlSec = Number(row.ttl_sec);
  if (row.token_ttl_sec != null) site.tokenTtlSec = Number(row.token_ttl_sec);
  if (row.mode) site.mode = row.mode as SiteConfig["mode"];
  const difficulty = parseJson<SiteConfig["difficulty"] | undefined>(row.difficulty, undefined);
  if (difficulty) site.difficulty = difficulty;

  const appId = row.provider_app_id as string | null;
  const appSecret = row.provider_app_secret as string | null;
  if (appId || appSecret || row.provider_options) {
    site.providerConfig = {
      appId: appId ?? undefined,
      appSecret: appSecret ?? undefined,
      options: parseJson<Record<string, unknown> | undefined>(row.provider_options, undefined),
    };
  }
  return { ...site, updatedAt: Number(row.updated_at ?? 0) };
}
