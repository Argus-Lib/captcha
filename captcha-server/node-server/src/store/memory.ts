import type { Store } from "../types.js";

interface Counter {
  value: number;
  exp: number;
}
interface KvEntry {
  value: string;
  exp: number;
}

export class MemoryStore implements Store {
  private counters = new Map<string, Counter>();
  private flags = new Map<string, number>();
  private kv = new Map<string, KvEntry>();
  private risks = new Map<string, { score: number; ttl: number }>();

  async incr(key: string, ttlSec: number): Promise<number> {
    const now = Date.now();
    const existing = this.counters.get(key);
    if (existing && existing.exp > now) {
      existing.value += 1;
      return existing.value;
    }
    this.counters.set(key, { value: 1, exp: now + ttlSec * 1000 });
    return 1;
  }

  async consume(key: string, ttlSec: number): Promise<boolean> {
    const now = Date.now();
    const exp = this.flags.get(key);
    if (exp && exp > now) return false;
    this.flags.set(key, now + ttlSec * 1000);
    return true;
  }

  async get(key: string): Promise<string | null> {
    // Check the string kv first, then fall back to numeric counters.
    const e = this.kv.get(key);
    if (e) {
      if (e.exp > Date.now()) return e.value;
      this.kv.delete(key);
      return null;
    }
    const c = this.counters.get(key);
    if (c && c.exp > Date.now()) return String(c.value);
    return null;
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    this.kv.set(key, { value, exp: Date.now() + ttlSec * 1000 });
  }

  async take(key: string): Promise<string | null> {
    const e = this.kv.get(key);
    if (!e) return null;
    this.kv.delete(key); // atomic enough for single-process (synchronous map op)
    return e.exp > Date.now() ? e.value : null;
  }

  async del(key: string): Promise<void> {
    this.counters.delete(key);
    this.flags.delete(key);
    this.kv.delete(key);
  }

  async setRisk(clientId: string, score: number, ttlSec: number): Promise<void> {
    this.risks.set(clientId, { score, ttl: ttlSec });
  }

  async close(): Promise<void> {
    this.counters.clear();
    this.flags.clear();
    this.kv.clear();
    this.risks.clear();
  }

  /** Housekeeping for long-running processes. */
  sweep(): void {
    const now = Date.now();
    for (const [k, e] of this.counters) if (e.exp <= now) this.counters.delete(k);
    for (const [k, exp] of this.flags) if (exp <= now) this.flags.delete(k);
    for (const [k, e] of this.kv) if (e.exp <= now) this.kv.delete(k);
  }
}
