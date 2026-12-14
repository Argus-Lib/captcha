/**
 * Config backend for the admin console. Two interchangeable implementations
 * with identical semantics (both go through @argus-lib/captcha-server/config):
 *   • local  — read/write the shared SQLite config directly (co-located host)
 *   • remote — drive a running server's /admin/api/* (separate deployment)
 *
 * The SiteView (grouped integration/provider) contract is the canonical shape
 * shared with the CLI and servers.
 */
import {
  type SiteView,
  SqliteStore,
  fromView,
  generateSecret,
  generateSiteCredentials,
  toView,
} from "@argus-lib/captcha-server/config";

export const KNOWN_PROVIDERS = ["argus", "turnstile", "recaptcha", "tencent", "aliyun", "douyin"];

export interface ConfigBackend {
  readonly mode: "local" | "remote";
  list(): Promise<SiteView[]>;
  get(siteKey: string): Promise<SiteView | null>;
  /** Create a site; returns the generated siteKey + one-time siteSecret. */
  create(view: Partial<SiteView>): Promise<{ siteKey: string; siteSecret: string }>;
  update(
    siteKey: string,
    view: Partial<SiteView>,
    opts?: { rotateSecret?: boolean },
  ): Promise<{ siteKey: string; siteSecret?: string }>;
  remove(siteKey: string): Promise<boolean>;
  providers(): Promise<string[]>;
  close(): void;
}

class LocalBackend implements ConfigBackend {
  readonly mode = "local" as const;
  constructor(private store: SqliteStore) {}

  static async open(path: string): Promise<LocalBackend> {
    return new LocalBackend(await SqliteStore.open({ path }));
  }

  async list(): Promise<SiteView[]> {
    return Object.entries(this.store.all()).map(([k, s]) => toView(k, s));
  }
  async get(siteKey: string): Promise<SiteView | null> {
    const s = this.store.get(siteKey);
    return s ? toView(siteKey, s) : null;
  }
  async create(view: Partial<SiteView>): Promise<{ siteKey: string; siteSecret: string }> {
    const { siteKey, secret } = generateSiteCredentials();
    const seeded = {
      kid: "k_default",
      secret,
      allowedOrigins: ["*"],
      challenges: ["behavior", "pow", "slider", "image"] as const,
    };
    this.store.upsert(siteKey, fromView(view, { ...seeded, challenges: [...seeded.challenges] }));
    return { siteKey, siteSecret: secret };
  }
  async update(
    siteKey: string,
    view: Partial<SiteView>,
    opts: { rotateSecret?: boolean } = {},
  ): Promise<{ siteKey: string; siteSecret?: string }> {
    const existing = this.store.get(siteKey);
    if (!existing) throw new Error(`unknown site: ${siteKey}`);
    const rotated = opts.rotateSecret ? generateSecret() : undefined;
    this.store.upsert(siteKey, fromView(view, existing, rotated));
    return { siteKey, siteSecret: rotated };
  }
  async remove(siteKey: string): Promise<boolean> {
    return this.store.delete(siteKey);
  }
  async providers(): Promise<string[]> {
    return KNOWN_PROVIDERS;
  }
  close(): void {
    this.store.close();
  }
}

class RemoteBackend implements ConfigBackend {
  readonly mode = "remote" as const;
  constructor(
    private base: string,
    private token: string,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "x-argus-admin": this.token };
    if (body !== undefined) headers["content-type"] = "application/json";
    const r = await fetch(this.base.replace(/\/$/, "") + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw new Error((j.error as string) ?? `HTTP ${r.status}`);
    return j as T;
  }

  async list(): Promise<SiteView[]> {
    return (await this.call<{ sites: SiteView[] }>("GET", "/admin/api/sites")).sites;
  }
  async get(siteKey: string): Promise<SiteView | null> {
    try {
      return await this.call<SiteView>("GET", `/admin/api/sites/${encodeURIComponent(siteKey)}`);
    } catch {
      return null;
    }
  }
  async create(view: Partial<SiteView>): Promise<{ siteKey: string; siteSecret: string }> {
    const r = await this.call<{ siteKey: string; integration?: { siteSecret: string } }>(
      "POST",
      "/admin/api/sites",
      view,
    );
    return { siteKey: r.siteKey, siteSecret: r.integration?.siteSecret ?? "" };
  }
  async update(
    siteKey: string,
    view: Partial<SiteView>,
    opts: { rotateSecret?: boolean } = {},
  ): Promise<{ siteKey: string; siteSecret?: string }> {
    const r = await this.call<{ siteKey: string; integration?: { siteSecret?: string } }>(
      "PUT",
      `/admin/api/sites/${encodeURIComponent(siteKey)}`,
      { ...view, regenerateSecret: opts.rotateSecret || undefined },
    );
    return { siteKey, siteSecret: r.integration?.siteSecret };
  }
  async remove(siteKey: string): Promise<boolean> {
    return (
      await this.call<{ removed: boolean }>(
        "DELETE",
        `/admin/api/sites/${encodeURIComponent(siteKey)}`,
      )
    ).removed;
  }
  async providers(): Promise<string[]> {
    return (await this.call<{ providers: string[] }>("GET", "/admin/api/providers")).providers;
  }
  close(): void {}
}

/** Build the backend from environment (local DB path or remote admin API). */
export async function createBackend(
  env: Record<string, string | undefined>,
): Promise<ConfigBackend> {
  const api = env.ARGUS_ADMIN_API;
  if (api) {
    const token = env.ARGUS_ADMIN_TOKEN;
    if (!token) throw new Error("ARGUS_ADMIN_API set but ARGUS_ADMIN_TOKEN missing");
    return new RemoteBackend(api, token);
  }
  const path = env.ARGUS_CONFIG_DB;
  if (!path)
    throw new Error("set ARGUS_CONFIG_DB (local SQLite) or ARGUS_ADMIN_API (remote server)");
  return LocalBackend.open(path);
}
