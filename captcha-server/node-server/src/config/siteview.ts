/**
 * SiteConfig ⇄ SiteView mapping and secret masking. This is the canonical
 * admin/config contract, consumed by both servers' /admin/api and by the admin
 * app + CLI. Mirrored by backend-sdk/captcha-rust.
 */
import { randomBytes } from "node:crypto";
import type { SiteConfig, SiteView } from "./types.js";

const MASK = "••••••";
const b64url = (b: Buffer) => b.toString("base64url");

/** Mask a secret for display: `••••••` + last 4 chars (or bare mask if short). */
export function mask(s: string): string {
  return s.length <= 4 ? MASK : `${MASK}${s.slice(-4)}`;
}

/** A masked value round-tripping from the UI keeps the existing secret. */
export function unmask(s: string | undefined): string | undefined {
  if (s === undefined) return undefined;
  if (s.startsWith(MASK)) return undefined; // came back masked → keep existing
  return s;
}

/** Generate a sitekey (ark_live_) and site secret (ars_live_) pair. */
export function generateSiteCredentials(): { siteKey: string; secret: string } {
  return {
    siteKey: `ark_live_${b64url(randomBytes(9))}`,
    secret: `ars_live_${b64url(randomBytes(24))}`,
  };
}

/** Rotate only the secret. */
export function generateSecret(): string {
  return `ars_live_${b64url(randomBytes(24))}`;
}

/** Internal SiteConfig -> grouped admin view (secrets masked). */
export function toView(siteKey: string, s: SiteConfig): SiteView {
  const provider: SiteView["provider"] =
    (s.provider ?? "argus") === "argus"
      ? { kind: "argus" }
      : {
          kind: s.provider as string,
          appId: s.providerConfig?.appId,
          appSecret: s.providerConfig?.appSecret ? mask(s.providerConfig.appSecret) : undefined,
          options: s.providerConfig?.options,
        };
  return {
    siteKey,
    integration: {
      siteSecret: s.secret ? mask(s.secret) : "",
      kid: s.kid,
      tokenMode: s.tokenMode ?? "signed",
      allowedOrigins: s.allowedOrigins ?? ["*"],
      accessibleIps: s.accessibleIps ?? [],
      challenges: s.challenges ?? ["behavior", "pow", "slider", "image"],
      ttlSec: s.ttlSec,
      tokenTtlSec: s.tokenTtlSec,
      disabled: !!s.disabled,
    },
    provider,
  };
}

/**
 * Grouped admin view -> internal SiteConfig (merge over `existing`; masked
 * secrets kept). When `rotatedSecret` is supplied it overrides the secret.
 */
export function fromView(
  view: Partial<SiteView>,
  existing: SiteConfig | undefined,
  rotatedSecret?: string,
): SiteConfig {
  const integration: Partial<SiteView["integration"]> = view.integration ?? {};
  const provider = view.provider;
  // Only an EXPLICIT `provider` switch to argus drops the vendor credentials —
  // an omitted provider on a partial update must keep the existing config.
  const providerKind = provider?.kind ?? existing?.provider ?? "argus";

  let secret: string;
  if (rotatedSecret) secret = rotatedSecret;
  else {
    // An empty or masked siteSecret means "keep existing" — never blank it.
    const provided = unmask(integration.siteSecret);
    secret = provided && provided.length > 0 ? provided : (existing?.secret ?? "");
  }

  const providerConfig =
    providerKind === "argus"
      ? undefined
      : {
          appId:
            (provider as { appId?: string } | undefined)?.appId ?? existing?.providerConfig?.appId,
          appSecret:
            unmask((provider as { appSecret?: string } | undefined)?.appSecret) ??
            existing?.providerConfig?.appSecret,
          options:
            (provider as { options?: Record<string, unknown> } | undefined)?.options ??
            existing?.providerConfig?.options,
        };

  return {
    kid: integration.kid ?? existing?.kid ?? "k_default",
    secret,
    provider: providerKind,
    providerConfig,
    allowedOrigins: integration.allowedOrigins ?? existing?.allowedOrigins ?? ["*"],
    accessibleIps: integration.accessibleIps ?? existing?.accessibleIps ?? [],
    challenges: (integration.challenges as SiteConfig["challenges"]) ??
      existing?.challenges ?? ["behavior", "pow", "slider", "image"],
    tokenMode: integration.tokenMode ?? existing?.tokenMode ?? "signed",
    ttlSec: integration.ttlSec ?? existing?.ttlSec,
    tokenTtlSec: integration.tokenTtlSec ?? existing?.tokenTtlSec,
    disabled: integration.disabled ?? existing?.disabled ?? false,
    mode: existing?.mode,
    difficulty: existing?.difficulty,
  };
}
