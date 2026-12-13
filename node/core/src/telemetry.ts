/**
 * Encrypted telemetry (ECIES) — the Argus analogue of Tencent's `eks`+`collect`.
 *
 * Per challenge, the server generates an ephemeral P-256 key pair. The private
 * key is sealed inside the (encrypted) challenge ticket — the client never sees
 * it. The public key is handed to the client. The client derives a shared secret
 * with its OWN ephemeral key, HKDFs it to an AES-256-GCM key, and encrypts the
 * telemetry bundle (trail + signals + fingerprint). The server decrypts it with
 * the private key from the ticket.
 *
 *   client pub C        server ephemeral (priv s, pub S)   -- S goes to client
 *   shared = ECDH(C, S) = ECDH(s, C)   (both sides derive the same)
 *   key    = HKDF-SHA256(shared, info="argus/telemetry/v1")
 *   collect = ephemeral C.pub (65B) ‖ iv(12B) ‖ AES-256-GCM(key, mk_bundle)
 *
 * This is forward-secret (ephemeral keys per challenge), authenticated (GCM tag
 * detects tampering), and stateless (the server recovers `s` from the ticket).
 *
 * HONEST LIMITATION: the client holds the shared secret, so this hides field
 * structure / the presence of a fingerprint (raising the cost of targeted
 * spoofing) and gives integrity + one-time session binding — but it does NOT
 * prove the telemetry wasn't fabricated. Server-side behavioural scoring is the
 * real anti-bot line; this layer is obfuscation + AEAD, like Tencent's collect.
 */
import { p256 } from "@noble/curves/nist.js";
import { gcm } from "@noble/ciphers/aes";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes } from "@noble/hashes/utils";
import { b64urlDecode, b64urlEncode, fromUtf8, utf8 } from "./crypto.js";
import type { TelemetryBundle } from "./types.js";

const INFO = "argus/telemetry/v1";
const TELEMETRY_TAG = "argus.tm.v1";
const P256_PUB_LEN = 65; // uncompressed 0x04 || X || Y

function toHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}
function fromHex(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Generate an ephemeral server key pair. `privHex` goes into the ticket. */
export function newTelemetryKeypair(): { privHex: string; pubB64: string } {
  const priv = p256.utils.randomSecretKey();
  const pub = p256.getPublicKey(priv, false); // uncompressed 65B
  return { privHex: toHex(priv), pubB64: b64urlEncode(pub) };
}

function deriveAesKey(priv: Uint8Array, peerPub: Uint8Array): Uint8Array {
  const shared = p256.getSharedSecret(priv, peerPub); // 33B prefix-stripped, fine for HKDF
  return hkdf(sha256, shared, undefined, utf8(INFO), 32);
}

/**
 * CLIENT side: encrypt a telemetry bundle for a challenge. Returns the opaque
 * `collect` string to send as `telemetry`. The client uses a fresh ephemeral
 * key each call, so two submissions never share a key.
 */
export function sealTelemetry(serverPubB64: string, bundle: TelemetryBundle): string {
  const serverPub = b64urlDecode(serverPubB64);
  const clientPriv = p256.utils.randomSecretKey();
  const clientPub = p256.getPublicKey(clientPriv, false);
  const key = deriveAesKey(clientPriv, serverPub);
  const iv = randomBytes(12);
  const plaintext = utf8(JSON.stringify(bundle));
  const ct = gcm(key, iv, undefined).encrypt(plaintext);
  // clientPub(65) ‖ iv(12) ‖ ct+tag
  const packed = new Uint8Array(clientPub.length + iv.length + ct.length);
  packed.set(clientPub, 0);
  packed.set(iv, clientPub.length);
  packed.set(ct, clientPub.length + iv.length);
  return `${TELEMETRY_TAG}.${b64urlEncode(packed)}`;
}

/**
 * SERVER side: decrypt a `collect` string using the private key from the
 * ticket. Throws on tamper / wrong key / malformed input.
 */
export function openTelemetry(privHex: string, collect: string): TelemetryBundle {
  const prefix = `${TELEMETRY_TAG}.`;
  if (!collect.startsWith(prefix)) throw new Error("ARGUS_TELEMETRY_INVALID");
  const packed = b64urlDecode(collect.slice(prefix.length));
  if (packed.length < P256_PUB_LEN + 12 + 16) throw new Error("ARGUS_TELEMETRY_INVALID");
  const clientPub = packed.subarray(0, P256_PUB_LEN);
  const iv = packed.subarray(P256_PUB_LEN, P256_PUB_LEN + 12);
  const ct = packed.subarray(P256_PUB_LEN + 12);
  const key = deriveAesKey(fromHex(privHex), clientPub);
  const plaintext = gcm(key, iv, undefined).decrypt(ct);
  return JSON.parse(fromUtf8(plaintext)) as TelemetryBundle;
}

export { fromHex as _fromHex, toHex as _toHex };
