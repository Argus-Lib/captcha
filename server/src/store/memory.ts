import type { Store } from "../types.js";

interface Entry {
  value: number;
  exp: number;
}

export class MemoryStore implements Store {
  private counters = new Map<string, Entry>();
  private flags = new Map<string, number>();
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
    const e = this.counters.get(key);
    if (e && e.exp > Date.now()) return String(e.value);
    return null;
  }

  async del(key: string): Promise<void> {
    this.counters.delete(key);
    this.flags.delete(key);
  }

  async setRisk(clientId: string, score: number, ttlSec: number): Promise<void> {
    this.risks.set(clientId, { score, ttl: ttlSec });
  }

  async close(): Promise<void> {
    this.counters.clear();
    this.flags.clear();
    this.risks.clear();
  }

  /** Housekeeping for long-running processes. */
  sweep(): void {
    const now = Date.now();
    for (const [k, e] of this.counters) if (e.exp <= now) this.counters.delete(k);
    for (const [k, exp] of this.flags) if (exp <= now) this.flags.delete(k);
  }
}
