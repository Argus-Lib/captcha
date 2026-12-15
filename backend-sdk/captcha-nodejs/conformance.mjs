// Run the shared token vectors against the verify SDK (signed/offline path).
import { readFileSync } from "node:fs";
import { verifyToken } from "./dist/index.js";

const path = process.argv[2];
if (!path) { console.error("usage: node conformance.mjs <vectors.json>"); process.exit(2); }
const v = JSON.parse(readFileSync(path, "utf8"));
let fail = 0;
const ok = (name, cond, detail) => cond ? console.log(`  PASS ${name}`) : (console.log(`  FAIL ${name} ${detail ?? ""}`), fail++);

for (const tc of v.valid) {
  const r = verifyToken(tc.token, v.secret, { now: v.now, ...(tc.opts ?? {}) });
  ok(`valid:${tc.name}`, r.valid && Object.entries(tc.claims).every(([k, val]) => r.claims[k] === val), r.valid ? "" : r.code);
}
for (const tc of v.invalid) {
  const r = verifyToken(tc.token, v.secret, { now: v.now, ...(tc.opts ?? {}) });
  ok(`invalid:${tc.name} (${tc.code})`, !r.valid && r.code === tc.code, r.valid ? "valid" : r.code);
}
console.log(fail === 0 ? "NODE: all vectors passed" : `NODE: ${fail} failures`);
process.exit(fail === 0 ? 0 : 1);
