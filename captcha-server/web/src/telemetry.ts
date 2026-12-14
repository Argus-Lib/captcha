/**
 * Client-side ECIES encryptor for the telemetry bundle — mirrors
 * captcha-core's `sealTelemetry` byte-for-byte so the server can open it.
 * Uses its own ephemeral key each call; the format is:
 *   "argus.tm.v1." + b64url( clientPub(65) ‖ iv(12) ‖ AES-256-GCM(ct+tag) )
 */
import { p256 } from "@noble/curves/nist.js";
import { gcm } from "@noble/ciphers/aes";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes } from "@noble/hashes/utils";

const INFO = "argus/telemetry/v1";
const TAG = "argus.tm.v1";

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function sealTelemetry(serverPubB64: string, bundle: unknown): string {
  const serverPub = b64urlDecode(serverPubB64);
  const clientPriv = p256.utils.randomSecretKey();
  const clientPub = p256.getPublicKey(clientPriv, false); // 65B uncompressed
  const shared = p256.getSharedSecret(clientPriv, serverPub);
  const key = hkdf(sha256, shared, undefined, new TextEncoder().encode(INFO), 32);
  const iv = randomBytes(12);
  const ct = gcm(key, iv, undefined).encrypt(new TextEncoder().encode(JSON.stringify(bundle)));
  const packed = new Uint8Array(clientPub.length + iv.length + ct.length);
  packed.set(clientPub, 0);
  packed.set(iv, clientPub.length);
  packed.set(ct, clientPub.length + iv.length);
  return `${TAG}.${b64urlEncode(packed)}`;
}
