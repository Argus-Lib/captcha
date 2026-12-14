import type { SqliteStore } from "./store.js";
/**
 * Hot-reload for the shared SQLite config. Servers call this once at boot to
 * pick up edits made by the CLI/admin in other processes without a restart.
 *
 * Polling `updated_at` is deliberate: the file is shared on disk, and a cheap
 * poll avoids a filesystem-watch dependency (and works across containers sharing
 * a volume, where inotify is unreliable). Edits are infrequent, so a 2s poll is
 * plenty.
 */
import type { SiteConfig } from "./types.js";

export interface ReloadHandle {
  /** Stop polling and release the timer. */
  close(): void;
}

export interface ReloadOptions {
  /** Poll interval in ms (default 2000). */
  intervalMs?: number;
}

/**
 * Poll the store; when another process commits a change, reload it and invoke
 * `onChange` with the fresh site map. `getSites()` returns the live map that
 * the server reads from, which this mutates in place.
 */
export function startReload(
  store: SqliteStore,
  getSites: () => Record<string, SiteConfig>,
  onChange: (sites: Record<string, SiteConfig>, added: string[], removed: string[]) => void,
  opts: ReloadOptions = {},
): ReloadHandle {
  let last = store.maxUpdatedAt();
  const sites = getSites();
  const bootstrapKeys = new Set(Object.keys(sites));
  const intervalMs = opts.intervalMs ?? 2000;
  let busy = false;

  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        const changed = await store.reload();
        const next = store.maxUpdatedAt();
        if (!changed || next <= last) return;
        last = next;
        const fresh = store.all();
        const before = new Set(Object.keys(sites));
        // Replace/insert every DB-managed site (drop the bookkeeping field).
        for (const [k, v] of Object.entries(fresh)) {
          const { updatedAt: _ts, ...clean } = v;
          sites[k] = clean;
        }
        // Remove sites that were DB-managed but are gone now; keep env bootstrap sites.
        const removed: string[] = [];
        for (const k of before) {
          if (!fresh[k] && !bootstrapKeys.has(k)) removed.push(k);
        }
        for (const k of removed) Reflect.deleteProperty(sites, k);
        const added = Object.keys(fresh).filter((k) => !before.has(k));
        onChange(sites, added, removed);
      } finally {
        busy = false;
      }
    })();
  }, intervalMs);
  timer.unref?.();
  return { close: () => clearInterval(timer) };
}
