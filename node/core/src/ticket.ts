import {
  aesGcmOpen,
  aesGcmSeal,
  b64urlDecode,
  b64urlEncode,
  fromUtf8,
  hkdfSha256,
  utf8,
} from "./crypto.js";
import type { AssetTicket, ChallengeTicket, ChallengeType } from "./types.js";

const TICKET_TAG = "argus.ch.v1";
const ASSET_TAG = "argus.as.v1";

export const TICKET_KEY_LABEL = "argus/ticket/v1";
export const ASSET_KEY_LABEL = "argus/asset/v1";
export const CLIENT_BIND_LABEL = "argus/client-bind/v1";

export function deriveTicketKey(masterKey: Uint8Array): Uint8Array {
  return hkdfSha256(masterKey, TICKET_KEY_LABEL);
}
export function deriveAssetKey(masterKey: Uint8Array): Uint8Array {
  return hkdfSha256(masterKey, ASSET_KEY_LABEL);
}
export function deriveClientBindKey(masterKey: Uint8Array): Uint8Array {
  return hkdfSha256(masterKey, CLIENT_BIND_LABEL);
}

function tagParts(tag: string): string[] {
  return tag.split("."); // e.g. ["argus","ch","v1"]
}

function seal(tag: string, key: Uint8Array, aad: string, obj: unknown): string {
  const { iv, ciphertext } = aesGcmSeal(key, utf8(aad), utf8(JSON.stringify(obj)));
  return `${tag}.${b64urlEncode(iv)}.${b64urlEncode(ciphertext)}`;
}

function open<T>(tag: string, key: Uint8Array, aad: string, token: string): T {
  const tagSegs = tagParts(tag);
  const parts = token.split(".");
  // <tag> (3 segments) + iv + ciphertext = tagSegs.length + 2
  if (parts.length !== tagSegs.length + 2) throw new Error("ARGUS_CHALLENGE_INVALID");
  for (let i = 0; i < tagSegs.length; i++) {
    if (parts[i] !== tagSegs[i]) throw new Error("ARGUS_CHALLENGE_INVALID");
  }
  const iv = b64urlDecode(parts[tagSegs.length] as string);
  const ciphertext = b64urlDecode(parts[tagSegs.length + 1] as string);
  if (iv.length !== 12 || ciphertext.length < 16) throw new Error("ARGUS_CHALLENGE_INVALID");
  // Throws on auth failure (wrong key/AAD/tamper) — caller maps to ARGUS_CHALLENGE_INVALID.
  const plaintext = aesGcmOpen(key, iv, utf8(aad), ciphertext);
  return JSON.parse(fromUtf8(plaintext)) as T;
}

// ---------- Challenge ticket ----------

export function ticketAad(sitekey: string, type: ChallengeType): string {
  return `${TICKET_TAG}|${sitekey}|${type}`;
}

export function sealTicket(masterKey: Uint8Array, ticket: ChallengeTicket): string {
  const key = deriveTicketKey(masterKey);
  return seal(TICKET_TAG, key, ticketAad(ticket.sk, ticket.ch), ticket);
}

/** @throws if invalid/tampered/AAD mismatch — map to ARGUS_CHALLENGE_INVALID. */
export function openTicket(
  masterKey: Uint8Array,
  token: string,
  sitekey: string,
  type: ChallengeType,
): ChallengeTicket {
  const key = deriveTicketKey(masterKey);
  return open<ChallengeTicket>(TICKET_TAG, key, ticketAad(sitekey, type), token);
}

// ---------- Asset token ----------

export function assetAad(sitekey: string): string {
  return `${ASSET_TAG}|${sitekey}`;
}

export function sealAsset(masterKey: Uint8Array, asset: AssetTicket): string {
  const key = deriveAssetKey(masterKey);
  return seal(ASSET_TAG, key, assetAad(asset.sk), asset);
}

export function openAsset(masterKey: Uint8Array, token: string, sitekey: string): AssetTicket {
  const key = deriveAssetKey(masterKey);
  return open<AssetTicket>(ASSET_TAG, key, assetAad(sitekey), token);
}
