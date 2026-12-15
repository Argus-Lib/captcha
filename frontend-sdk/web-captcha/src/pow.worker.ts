import { sha256 } from "@noble/hashes/sha256";

interface SolveRequest {
  challenge: string;
  difficultyBits: number;
}

function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const b of bytes) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    let mask = 0x80;
    while ((b & mask) === 0) {
      bits++;
      mask >>= 1;
    }
    break;
  }
  return bits;
}

function le32(n: number): Uint8Array {
  const out = new Uint8Array(4);
  const v = n >>> 0;
  out[0] = v & 0xff;
  out[1] = (v >>> 8) & 0xff;
  out[2] = (v >>> 16) & 0xff;
  out[3] = (v >>> 24) & 0xff;
  return out;
}

function solve({ challenge, difficultyBits }: SolveRequest): number {
  const c = new TextEncoder().encode(challenge);
  const buf = new Uint8Array(c.length + 4);
  buf.set(c, 0);
  for (let nonce = 0; nonce <= 0xffffffff; nonce++) {
    buf.set(le32(nonce), c.length);
    if (leadingZeroBits(sha256(buf)) >= difficultyBits) return nonce;
  }
  throw new Error("nonce space exhausted");
}

self.onmessage = (ev: MessageEvent<SolveRequest>) => {
  try {
    const nonce = solve(ev.data);
    (self as unknown as Worker).postMessage({ ok: true, nonce });
  } catch (e) {
    (self as unknown as Worker).postMessage({ ok: false, error: String(e) });
  }
};
