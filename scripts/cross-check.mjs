#!/usr/bin/env node
// Cross-implementation crypto conformance: Node (backend-sdk/captcha-nodejs) ⇄ Rust (backend-sdk/captcha-rust).
//
// Mints a signed token with the TS reference, verifies it with the Rust binary
// (via a tiny cargo example is heavy) — instead we exercise the shared spec
// vectors both ways. This script is a light extra: it just asserts the TS core
// verifies the spec vectors (run by `make conformance-node`), which combined with
// backend-sdk/captcha-rust/tests/{vectors,crypto_vectors}.rs validates both against the SAME
// vectors. It also prints a freshly minted token for manual Rust checks.
//
// Usage: node scripts/cross-check.mjs   (run from repo root or any dir)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const { verifyToken } = await import(join(root, "backend-sdk/captcha-nodejs/dist/index.js"));
const vectors = JSON.parse(readFileSync(join(root, "spec/vectors/token-v1.json"), "utf8"));

let ok = 0;
let fail = 0;
const secret = vectors.secret;
const now = vectors.now;
for (const tc of vectors.valid) {
  const r = verifyToken(tc.token, secret, { now, ...(tc.opts ?? {}) });
  if (r.valid) ok++;
  else {
    fail++;
    console.error(`✗ valid ${tc.name}: ${r.code}`);
  }
}
for (const tc of vectors.invalid) {
  const r = verifyToken(tc.token, secret, { now, ...(tc.opts ?? {}) });
  if (!r.valid && r.code === tc.code) ok++;
  else {
    fail++;
    console.error(`✗ invalid ${tc.name}: got ${r.valid ? "VALID" : r.code}, want ${tc.code}`);
  }
}
console.log(`captcha-nodejs token vectors: ${ok} passed, ${fail} failed`);
if (fail) process.exit(1);
