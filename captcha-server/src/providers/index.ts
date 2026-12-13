import type { Provider } from "./types.js";
import { turnstile, recaptcha, tencent, aliyun, douyin } from "./builtin.js";

/**
 * Provider registry. "argus" is the native provider (handled by the main
 * challenge/token flow, not the proxy). Third-party providers are registered here
 * and dispatched by the unified /v1/verify gateway.
 */
const registry = new Map<string, Provider>([
  [turnstile.name, turnstile],
  [recaptcha.name, recaptcha],
  [tencent.name, tencent],
  [aliyun.name, aliyun],
  [douyin.name, douyin],
]);

export function getProvider(name: string): Provider | undefined {
  return registry.get(name);
}

/** Register/override a provider adapter (extensibility for any vendor). */
export function registerProvider(p: Provider): void {
  registry.set(p.name, p);
}

export function listProviders(): string[] {
  return [...registry.keys()];
}
