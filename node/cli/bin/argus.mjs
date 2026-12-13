#!/usr/bin/env node
// Argus CLI — key generation and utilities. Secrets are printed to stdout only.
import { randomBytes } from "node:crypto";

const cmd = process.argv[2] ?? "help";

function b64url(buf) {
  return buf.toString("base64url");
}

function keygen() {
  const masterKey = b64url(randomBytes(32));
  const sitekey = `ark_live_${randomBytes(9).toString("base64url")}`;
  const secret = `ars_live_${randomBytes(24).toString("base64url")}`;
  const kid = `k_${new Date().toISOString().slice(0, 7).replace("-", "_")}`;
  const out = {
    masterKey,
    sites: {
      [sitekey]: { kid, secret, allowedOrigins: ["*"], challenges: ["behavior", "pow", "slider", "image"] },
    },
  };
  console.log("# Argus key material — store masterKey and secret in a secret manager, never commit.");
  console.log("# Paste into your config (or use env vars ARGUS_MASTER_KEY / ARGUS_SITE_SECRET).\n");
  console.log(JSON.stringify(out, null, 2));
}

function secretOnly() {
  console.log(b64url(randomBytes(24)));
}

async function verify() {
  const token = process.argv[3];
  const secret = process.argv[4] ?? process.env.ARGUS_SITE_SECRET;
  if (!token || !secret) {
    console.error("usage: argus verify <token> [secret]  (or set ARGUS_SITE_SECRET)");
    process.exit(2);
  }
  const { verifyToken } = await import("@argus-lib/captcha-core");
  const r = verifyToken(token, secret);
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.valid ? 0 : 1);
}

function help() {
  console.log(`@argus-lib/captcha-cli
Usage: argus <command>

Commands:
  keygen            Generate a master key + a demo site key/secret
  secret            Print a single random 32-byte base64url secret
  verify <token>    Verify a token offline (site secret via arg or env)
`);
}

switch (cmd) {
  case "keygen": keygen(); break;
  case "secret": secretOnly(); break;
  case "verify": await verify(); break;
  default: help();
}
