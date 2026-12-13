import { hkdf } from "@noble/hashes/hkdf";
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { gcm } from "@noble/ciphers/aes";
import { randomBytes } from "@noble/hashes/utils";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** base64url without padding (RFC 4648 §5). */
export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] as number);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  const padded = pad === 0 ? b64 : b64 + "=".repeat(4 - pad);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const utf8 = (s: string): Uint8Array => enc.encode(s);
export const fromUtf8 = (b: Uint8Array): string => dec.decode(b);

export function hmacSha256(key: string | Uint8Array, data: Uint8Array | string): Uint8Array {
  const k = typeof key === "string" ? utf8(key) : key;
  const d = typeof data === "string" ? utf8(data) : data;
  return hmac(sha256, k, d);
}

export function sha256Bytes(data: Uint8Array | string): Uint8Array {
  return sha256(typeof data === "string" ? utf8(data) : data);
}

/** HKDF-SHA256 with empty salt (32 zero bytes), returns `length` bytes (default 32). */
export function hkdfSha256(
  masterKey: Uint8Array,
  info: string,
  length = 32,
): Uint8Array {
  return hkdf(sha256, masterKey, new Uint8Array(0), utf8(info), length);
}

/** Constant-time equality for two byte arrays of equal length. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** Constant-time string equality (UTF-8 encoded). */
export function timingSafeEqualStr(a: string, b: string): boolean {
  return timingSafeEqual(utf8(a), utf8(b));
}

export function randomBytesN(n: number): Uint8Array {
  return randomBytes(n);
}

/**
 * AES-256-GCM seal. Returns `iv || ciphertext || tag` packed as one buffer.
 * Key must be 32 bytes.
 */
export function aesGcmSeal(
  key: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): { iv: Uint8Array; ciphertext: Uint8Array } {
  const iv = randomBytes(12);
  const cipher = gcm(key, iv, aad);
  return { iv, ciphertext: cipher.encrypt(plaintext) };
}

/**
 * AES-256-GCM open. `ciphertext` must include the 16-byte GCM tag appended.
 * Throws if authentication fails (wrong key / AAD / tampered).
 */
export function aesGcmOpen(
  key: Uint8Array,
  iv: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Uint8Array {
  const cipher = gcm(key, iv, aad);
  return cipher.decrypt(ciphertext);
}
