import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyToken } from "../src/token.js";
import { checkPow, leadingZeroBits, powDigest } from "../src/pow.js";
import { deriveTicketKey, openTicket } from "../src/ticket.js";

const here = dirname(fileURLToPath(import.meta.url));
const vecDir = resolve(here, "../../../spec/vectors");
const load = (f: string) => JSON.parse(readFileSync(resolve(vecDir, f), "utf8"));

interface TokenVectors {
  secret: string;
  sitekey: string;
  now: number;
  valid: Array<{ name: string; token: string; claims: Record<string, unknown>; opts?: Record<string, unknown> }>;
  invalid: Array<{ name: string; token: string; code: string; opts?: Record<string, unknown> }>;
}

describe("token vectors (spec/vectors/token-v1.json)", () => {
  const v = load("token-v1.json") as TokenVectors;

  for (const tc of v.valid) {
    it(`valid: ${tc.name}`, () => {
      const r = verifyToken(tc.token, v.secret, { now: v.now, ...(tc.opts ?? {}) });
      expect(r.valid).toBe(true);
      if (r.valid) {
        for (const [k, val] of Object.entries(tc.claims)) {
          expect((r.claims as Record<string, unknown>)[k]).toBe(val);
        }
      }
    });
  }

  for (const tc of v.invalid) {
    it(`invalid: ${tc.name} -> ${tc.code}`, () => {
      const r = verifyToken(tc.token, v.secret, { now: v.now, skewSec: v.now ? 60 : 60, ...(tc.opts ?? {}) });
      expect(r.valid).toBe(false);
      if (!r.valid) expect(r.code).toBe(tc.code);
    });
  }
});

describe("pow vectors (spec/vectors/pow-v1.json)", () => {
  const v = load("pow-v1.json") as {
    challenge: string;
    difficultyBits: number;
    nonce: number;
    digestHex: string;
    rejectNonce: number;
  };
  it("accepts the solution nonce", () => {
    expect(checkPow(v.challenge, v.difficultyBits, v.nonce)).toBe(true);
    const hex = Array.from(powDigest(v.challenge, v.nonce))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    expect(hex).toBe(v.digestHex);
  });
  it("rejects rejectNonce", () => {
    expect(checkPow(v.challenge, v.difficultyBits, v.rejectNonce)).toBe(false);
  });
  it("leadingZeroBits sanity", () => {
    expect(leadingZeroBits(new Uint8Array([0x00, 0x0f]))).toBe(12);
    expect(leadingZeroBits(new Uint8Array([0x80]))).toBe(0);
  });
});

describe("ticket vector (spec/vectors/ticket-v1.json)", () => {
  const v = load("ticket-v1.json") as {
    masterKeyHex: string;
    ticketKeyHex: string;
    sitekey: string;
    type: "slider";
    ticket: string;
    plaintextJson: string;
  };
  const masterKey = Uint8Array.from(Buffer.from(v.masterKeyHex, "hex"));

  it("derives the documented ticket key", () => {
    const key = deriveTicketKey(masterKey);
    expect(Buffer.from(key).toString("hex")).toBe(v.ticketKeyHex);
  });
  it("opens the ticket to the documented plaintext", () => {
    const t = openTicket(masterKey, v.ticket, v.sitekey, v.type);
    expect(JSON.stringify(t)).toBe(v.plaintextJson);
    expect((t.ans as { x: number }).x).toBe(182);
  });
  it("fails to open under a different sitekey (AAD)", () => {
    expect(() => openTicket(masterKey, v.ticket, "ark_live_other", v.type)).toThrow();
  });
});
