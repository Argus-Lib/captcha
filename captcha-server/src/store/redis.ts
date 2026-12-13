import type { Store } from "../types.js";

/**
 * Redis-backed store. Uses `SET NX EX` for one-time flags and `INCR`+`EXPIRE`
 * for counters. `ioredis` is an optional dependency; imported dynamically so
 * stateless deployments never require it.
 */
export class RedisStore implements Store {
  // biome-ignore lint/suspicious/noExplicitAny: ioredis client type loaded dynamically
  private client: any;

  // biome-ignore lint/suspicious/noExplicitAny: ioredis constructor loaded dynamically
  private constructor(client: any) {
    this.client = client;
  }

  static async create(redisUrl: string): Promise<RedisStore> {
    let Redis: new (url: string, options?: Record<string, unknown>) => unknown;
    try {
      // ioredis is an optional dependency, resolved at runtime.
      const mod = (await import("ioredis")) as unknown as {
        default: new (url: string, options?: Record<string, unknown>) => unknown;
      };
      Redis = mod.default;
    } catch {
      throw new Error("ARGUS_REDIS_URL set but `ioredis` is not installed");
    }
    const client = new Redis(redisUrl, { maxRetriesPerRequest: 2, lazyConnect: false });
    return new RedisStore(client);
  }

  async incr(key: string, ttlSec: number): Promise<number> {
    const multi = this.client.multi();
    multi.incr(key);
    multi.expire(key, ttlSec, "NX");
    const res = await multi.exec();
    // res[0] = [err, value]
    const value = Array.isArray(res) && res[0] ? Number(res[0][1]) : 0;
    return value || 1;
  }

  async consume(key: string, ttlSec: number): Promise<boolean> {
    const set = await this.client.set(key, "1", "EX", ttlSec, "NX");
    return set === "OK";
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    await this.client.set(key, value, "EX", ttlSec);
  }

  async take(key: string): Promise<string | null> {
    // GETDEL is atomic (Redis 6.2+): read-and-consume in one op.
    try {
      return await this.client.getdel(key);
    } catch {
      // Fallback for older Redis: GET then DEL (small race window).
      const v = await this.client.get(key);
      if (v != null) await this.client.del(key);
      return v;
    }
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async setRisk(clientId: string, score: number, ttlSec: number): Promise<void> {
    await this.client.set(`argus:risk:${clientId}`, String(score), "EX", ttlSec);
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}
