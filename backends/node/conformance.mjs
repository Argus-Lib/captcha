// Runs the shared token vectors against the Node verifier.
// Usage: node conformance.mjs ../../spec/vectors/token-v1.json
import { readFileSync } from "node:fs";
import { verifyToken } from "./index.mjs";

const path = process.argv[2];
if (!path) {
  console.error("usage: node conformance.mjs <vectors.json>");
  process.exit(2);
}
const v = JSON.parse(readFileSync(path, "utf8"));
let fail = 0;
const ok = (name, cond, detail) => {
  if (cond) console.log(`  PASS ${name}`);
  else {
    console.log(`  FAIL ${name}${detail ? ` (${detail})` : ""}`);
    fail++;
  }
};

for (const tc of v.valid) {
  const r = verifyToken(tc.token, v.secret, { now: v.now, ...(tc.opts ?? {}) });
  const claimsOk =
    r.valid && Object.entries(tc.claims).every(([k, val]) => r.claims[k] === val);
  ok(`valid:${tc.name}`, claimsOk, r.valid ? "" : r.code);
}
for (const tc of v.invalid) {
  const r = verifyToken(tc.token, v.secret, { now: v.now, ...(tc.opts ?? {}) });
  ok(`invalid:${tc.name} (${tc.code})`, !r.valid && r.code === tc.code, r.valid ? "valid" : r.code);
}

console.log(fail === 0 ? "NODE: all vectors passed" : `NODE: ${fail} failures`);
process.exit(fail === 0 ? 0 : 1);
