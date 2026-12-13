export { buildApp, argusPlugin, type ArgusContext } from "./app.js";
export type { ArgusOptions, SiteConfig, Store, ProviderKind, ProviderConfig } from "./types.js";
export { MemoryStore } from "./store/memory.js";
export { RedisStore } from "./store/redis.js";
// Multi-provider gateway: adapters + extensibility.
export { getProvider, registerProvider, listProviders } from "./providers/index.js";
export type { Provider, ProviderResult, WidgetSpec } from "./providers/types.js";
// Re-export core verify so site backends can use a single package.
export {
  verifyToken,
  verifyTokenAsync,
  type TokenClaims,
  type VerifyOptions,
  type VerifyResult,
} from "@argus-lib/captcha-core";
