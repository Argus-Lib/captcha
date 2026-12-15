export * from "./guard.js";
export { argusFastifyGuard } from "./fastify.js";
// Re-export the low-level offline verifier for manual use.
export {
  verifyToken,
  verifyTokenAsync,
  type TokenClaims,
  type VerifyOptions,
  type VerifyResult,
} from "@argus-lib/captcha-core";
