import { deriveAssetKey, deriveClientBindKey, deriveTicketKey } from "@argus-lib/captcha-core";
import type { ArgusOptions, SiteConfig } from "./types.js";

const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export function decodeMasterKey(masterKeyB64: string): Uint8Array {
  if (!B64URL_RE.test(masterKeyB64)) throw new Error("masterKey must be base64url");
  const buf = Buffer.from(masterKeyB64.replace(/-/g, "+").replace(/_/g, "/") + padding(masterKeyB64.length), "base64");
  if (buf.length !== 32) throw new Error(`masterKey must be 32 bytes (got ${buf.length})`);
  return new Uint8Array(buf);
}

function padding(n: number): string {
  const r = n % 4;
  return r === 0 ? "" : "=".repeat(4 - r);
}

export interface DerivedKeys {
  masterKey: Uint8Array;
  ticketKey: Uint8Array;
  assetKey: Uint8Array;
  clientBindKey: Uint8Array;
}

export function deriveKeys(opts: ArgusOptions): DerivedKeys {
  const masterKey = decodeMasterKey(opts.masterKey);
  // masterKey is the single source; we pass it into core's HKDF helpers.
  return {
    masterKey,
    ticketKey: deriveTicketKey(masterKey),
    assetKey: deriveAssetKey(masterKey),
    clientBindKey: deriveClientBindKey(masterKey),
  };
}

export function findSite(opts: ArgusOptions, sitekey: string): SiteConfig | undefined {
  return opts.sites[sitekey];
}

/** Strip secrets before any logging. */
export function redactConfig(opts: ArgusOptions): Record<string, unknown> {
  const sites: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(opts.sites)) {
    sites[k] = { kid: v.kid, mode: v.mode, allowedOrigins: v.allowedOrigins, challenges: v.challenges };
  }
  return { publicUrl: opts.publicUrl, mode: opts.mode, sites };
}
