import { sha256Bytes, utf8 } from "./crypto.js";

/** Count leading zero bits of a byte buffer. */
export function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const b of bytes) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    // number of leading zeros within this byte
    let mask = 0x80;
    let count = 0;
    while ((b & mask) === 0) {
      count++;
      mask >>= 1;
    }
    bits += count;
    break;
  }
  return bits;
}

function le32(nonce: number): Uint8Array {
  const out = new Uint8Array(4);
  const v = nonce >>> 0;
  out[0] = v & 0xff;
  out[1] = (v >>> 8) & 0xff;
  out[2] = (v >>> 16) & 0xff;
  out[3] = (v >>> 24) & 0xff;
  return out;
}

/** sha256(challenge_bytes || le32(nonce)). */
export function powDigest(challenge: string, nonce: number): Uint8Array {
  const c = utf8(challenge);
  const n = le32(nonce);
  const buf = new Uint8Array(c.length + 4);
  buf.set(c, 0);
  buf.set(n, c.length);
  return sha256Bytes(buf);
}

export function checkPow(challenge: string, difficultyBits: number, nonce: number): boolean {
  if (!Number.isInteger(nonce) || nonce < 0 || nonce > 0xffffffff) return false;
  return leadingZeroBits(powDigest(challenge, nonce)) >= difficultyBits;
}

/** Synchronous solver (used in tests/CLI; the browser uses the worker). */
export function solvePow(challenge: string, difficultyBits: number, max = 0xffffffff): number {
  for (let nonce = 0; nonce <= max; nonce++) {
    if (leadingZeroBits(powDigest(challenge, nonce)) >= difficultyBits) return nonce;
  }
  throw new Error("ARGUS_INTERNAL: nonce space exhausted");
}
