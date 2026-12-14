#!/usr/bin/env node
// Argus CLI — operations tool for site/provider configuration.
//
// Two backends with identical semantics (both go through @argus-lib/captcha-server/config):
//   • local  (default): read/write the shared SQLite config directly (co-located host)
//   • remote (--api <url> --token <tok>): drive a running server's /admin/api/*
//
// Secrets are printed to stdout only. The CLI never touches masterKey/publicUrl —
// those are deployment-global (env/config), not per-site config.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  SqliteStore,
  fromView,
  generateSecret,
  generateSiteCredentials,
  toView,
} from "@argus-lib/captcha-server/config";

const b64url = (buf) => buf.toString("base64url");

// ---------------------------------------------------------------------------
// Argument parsing: positionals + `--key value` / `--key=value` / `--flag`
// ---------------------------------------------------------------------------
function parse(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[a.slice(2)] = next;
          i++;
        } else {
          flags[a.slice(2)] = true;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function die(msg, code = 2) {
  console.error(msg);
  process.exit(code);
}

function readBody(flags) {
  if (flags.json !== undefined) {
    const raw = flags.json === "-" || flags.json === true ? readFileSync(0, "utf8") : flags.json;
    try {
      return JSON.parse(raw);
    } catch (e) {
      die(`invalid JSON: ${e.message}`);
    }
  }
  if (flags.file) {
    try {
      return JSON.parse(readFileSync(flags.file, "utf8"));
    } catch (e) {
      die(`cannot read ${flags.file}: ${e.message}`);
    }
  }
  return {};
}

/** Build a partial SiteView from convenience flags (merged under any --json body). */
function viewFromFlags(flags) {
  const integration = {};
  if (flags.origins !== undefined) integration.allowedOrigins = csv(flags.origins);
  if (flags.challenges !== undefined) integration.challenges = csv(flags.challenges);
  if (flags.ips !== undefined) integration.accessibleIps = csv(flags.ips);
  if (flags["token-mode"]) integration.tokenMode = flags["token-mode"];
  if (flags.kid) integration.kid = flags.kid;
  if (flags.ttl !== undefined) integration.ttlSec = Number(flags.ttl);
  if (flags["token-ttl"] !== undefined) integration.tokenTtlSec = Number(flags["token-ttl"]);
  if (flags.disabled === "true" || flags.disabled === true) integration.disabled = true;
  if (flags.disabled === "false") integration.disabled = false;

  const view = {};
  if (Object.keys(integration).length) view.integration = integration;
  if (flags.provider) {
    const provider = { kind: flags.provider };
    if (flags["app-id"]) provider.appId = flags["app-id"];
    if (flags["app-secret"]) provider.appSecret = flags["app-secret"];
    if (flags.options) {
      try {
        provider.options = JSON.parse(flags.options);
      } catch (e) {
        die(`--options must be JSON: ${e.message}`);
      }
    }
    view.provider = provider;
  }
  return view;
}

function csv(s) {
  return String(s)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/** Deep-ish merge so an explicit --json body plus flags compose (flags win). */
function mergeViews(base, over) {
  return {
    ...base,
    ...over,
    integration: { ...(base.integration ?? {}), ...(over.integration ?? {}) },
    provider: over.provider ?? base.provider,
  };
}

// ---------------------------------------------------------------------------
// Backends
// ---------------------------------------------------------------------------
const KNOWN_PROVIDERS = ["argus", "turnstile", "recaptcha", "tencent", "aliyun", "douyin"];

async function localBackend(flags) {
  const path = flags.db ?? process.env.ARGUS_CONFIG_DB;
  if (!path)
    die(
      "local mode needs a config DB: pass --db <file> or set ARGUS_CONFIG_DB (or use --api <url>)",
    );
  const store = await SqliteStore.open({ path });
  return {
    mode: "local",
    async list() {
      const all = store.all();
      return Object.entries(all).map(([k, s]) => toView(k, s));
    },
    async get(siteKey) {
      const s = store.get(siteKey);
      return s ? toView(siteKey, s) : null;
    },
    async create(view) {
      const { siteKey, secret } = generateSiteCredentials();
      const seeded = {
        kid: "k_default",
        secret,
        allowedOrigins: ["*"],
        challenges: ["behavior", "pow", "slider", "image"],
      };
      store.upsert(siteKey, fromView(view, seeded));
      return { siteKey, siteSecret: secret };
    },
    async update(siteKey, view, rotate) {
      const existing = store.get(siteKey);
      if (!existing) die(`unknown site: ${siteKey}`, 1);
      const rotated = rotate ? generateSecret() : undefined;
      store.upsert(siteKey, fromView(view, existing, rotated));
      return { siteKey, siteSecret: rotated };
    },
    async remove(siteKey) {
      return store.delete(siteKey);
    },
    async providers() {
      return KNOWN_PROVIDERS;
    },
    async exportAll() {
      return store.all();
    },
    async importAll(rows) {
      let n = 0;
      for (const [k, v] of Object.entries(rows)) {
        store.upsert(k, v);
        n++;
      }
      return n;
    },
    close() {
      store.close();
    },
  };
}

function remoteBackend(api, token) {
  const base = api.replace(/\/$/, "");
  if (!token) die("remote mode needs --token <ARGUS_ADMIN_TOKEN> or env ARGUS_ADMIN_TOKEN");
  const call = async (method, path, body) => {
    // Only send content-type when there is a body — Fastify rejects an empty
    // application/json body (FST_ERR_CTP_EMPTY_JSON_BODY) on e.g. DELETE.
    const headers = { "x-argus-admin": token };
    if (body) headers["content-type"] = "application/json";
    const r = await fetch(base + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) die(`${method} ${path} → ${r.status}: ${j.error ?? JSON.stringify(j)}`, 1);
    return j;
  };
  return {
    mode: "remote",
    async list() {
      return (await call("GET", "/admin/api/sites")).sites;
    },
    async get(siteKey) {
      try {
        return await call("GET", `/admin/api/sites/${encodeURIComponent(siteKey)}`);
      } catch {
        return null;
      }
    },
    async create(view) {
      const r = await call("POST", "/admin/api/sites", view);
      return { siteKey: r.siteKey, siteSecret: r.integration?.siteSecret };
    },
    async update(siteKey, view, rotate) {
      const r = await call("PUT", `/admin/api/sites/${encodeURIComponent(siteKey)}`, {
        ...view,
        regenerateSecret: rotate || undefined,
      });
      return { siteKey, siteSecret: r.integration?.siteSecret };
    },
    async remove(siteKey) {
      return (await call("DELETE", `/admin/api/sites/${encodeURIComponent(siteKey)}`)).removed;
    },
    async providers() {
      return (await call("GET", "/admin/api/providers")).providers;
    },
    async exportAll() {
      // Remote export is masked; for a full (with-secrets) export use local mode.
      return (await call("GET", "/admin/api/sites")).sites;
    },
    async importAll() {
      die("import is only supported in local mode (secrets cannot be imported via the masked API)");
    },
    close() {},
  };
}

async function backend(flags) {
  return flags.api
    ? remoteBackend(flags.api, flags.token ?? process.env.ARGUS_ADMIN_TOKEN)
    : localBackend(flags);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
function keygen() {
  const masterKey = b64url(randomBytes(32));
  const sitekey = `ark_live_${b64url(randomBytes(9))}`;
  const secret = `ars_live_${b64url(randomBytes(24))}`;
  const kid = `k_${new Date().toISOString().slice(0, 7).replace("-", "_")}`;
  const out = {
    masterKey,
    sites: {
      [sitekey]: {
        kid,
        secret,
        allowedOrigins: ["*"],
        challenges: ["behavior", "pow", "slider", "image"],
      },
    },
  };
  console.log(
    "# Argus key material — store masterKey and secret in a secret manager, never commit.",
  );
  console.log("# Paste into your config (or use env vars ARGUS_MASTER_KEY / ARGUS_SITE_SECRET).\n");
  console.log(JSON.stringify(out, null, 2));
}

function secretOnly() {
  console.log(b64url(randomBytes(24)));
}

async function verify(flags, positional) {
  const token = positional[0];
  const secret = positional[1] ?? process.env.ARGUS_SITE_SECRET;
  if (!token || !secret) die("usage: argus verify <token> [secret]  (or set ARGUS_SITE_SECRET)");
  const { verifyToken } = await import("@argus-lib/captcha-core");
  const r = verifyToken(token, secret);
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.valid ? 0 : 1);
}

async function site(flags, positional) {
  const sub = positional[0];
  const be = await backend(flags);
  try {
    switch (sub) {
      case "list": {
        const sites = await be.list();
        if (flags.json) {
          console.log(JSON.stringify(sites, null, 2));
        } else {
          printTable(sites);
        }
        break;
      }
      case "get": {
        const k = positional[1];
        if (!k) die("usage: argus site get <sitekey>");
        const v = await be.get(k);
        if (!v) die(`unknown site: ${k}`, 1);
        console.log(JSON.stringify(v, null, 2));
        break;
      }
      case "create": {
        const view = mergeViews(readBody(flags), viewFromFlags(flags));
        const r = await be.create(view);
        console.log(`created ${r.siteKey}`);
        console.log(`siteSecret: ${r.siteSecret}`);
        console.log("(save the secret now — it is not shown again)");
        break;
      }
      case "update": {
        const k = positional[1];
        if (!k) die("usage: argus site update <sitekey> [--fields…] [--rotate-secret]");
        const view = mergeViews(readBody(flags), viewFromFlags(flags));
        const rotate = flags["rotate-secret"] === true || flags["rotate-secret"] === "true";
        const r = await be.update(k, view, rotate);
        console.log(`updated ${k}${rotate ? " (secret rotated)" : ""}`);
        if (r.siteSecret) console.log(`new siteSecret: ${r.siteSecret}`);
        break;
      }
      case "delete": {
        const k = positional[1];
        if (!k) die("usage: argus site delete <sitekey>");
        const removed = await be.remove(k);
        console.log(removed ? `deleted ${k}` : `not found: ${k}`);
        break;
      }
      case "rotate-secret": {
        const k = positional[1];
        if (!k) die("usage: argus site rotate-secret <sitekey>");
        const r = await be.update(k, {}, true);
        console.log(`rotated ${k}`);
        console.log(`new siteSecret: ${r.siteSecret}`);
        break;
      }
      case "export": {
        const all = await be.exportAll();
        console.log(JSON.stringify(all, null, 2));
        break;
      }
      case "import": {
        const rows = readBody(flags);
        const n = await be.importAll(rows);
        console.log(`imported ${n} site(s)`);
        break;
      }
      default:
        die("usage: argus site <list|get|create|update|delete|rotate-secret|export|import>");
    }
  } finally {
    be.close();
  }
}

async function providers(flags) {
  const be = await backend(flags);
  try {
    console.log((await be.providers()).join("\n"));
  } finally {
    be.close();
  }
}

async function doctor(flags) {
  const ok = [];
  const warn = [];
  const err = [];
  const mk = process.env.ARGUS_MASTER_KEY;
  if (!mk) warn.push("ARGUS_MASTER_KEY not set (the server needs it; the CLI does not)");
  else if (!/^[A-Za-z0-9_-]{43}$/.test(mk))
    warn.push("ARGUS_MASTER_KEY does not look like 32-byte base64url");

  const be = await backend(flags);
  try {
    const sites = await be.list();
    ok.push(`${sites.length} site(s) visible (${be.mode})`);
    for (const s of sites) {
      const key = s.siteKey;
      if (be.mode === "local") {
        const st = await be.get(key);
        if (!st) err.push(`${key}: not readable`);
        if (s.integration?.disabled) warn.push(`${key}: disabled`);
      }
      if ((s.provider?.kind ?? "argus") !== "argus") {
        const appId = s.provider?.appId;
        if (!appId) warn.push(`${key}: ${s.provider.kind} provider missing appId`);
      }
    }
  } finally {
    be.close();
  }
  for (const l of ok) console.log(`✓ ${l}`);
  for (const l of warn) console.log(`! ${l}`);
  for (const l of err) console.log(`✗ ${l}`);
  process.exit(err.length ? 1 : 0);
}

function printTable(sites) {
  if (!sites.length) {
    console.log("(no sites)");
    return;
  }
  const rows = sites.map((s) => ({
    siteKey: s.siteKey,
    provider: s.provider?.kind ?? "argus",
    token: s.integration?.tokenMode ?? "signed",
    status: s.integration?.disabled ? "disabled" : "enabled",
    origins: (s.integration?.allowedOrigins ?? []).join(" "),
  }));
  const cols = ["siteKey", "provider", "token", "status", "origins"];
  const width = Object.fromEntries(
    cols.map((c) => [c, Math.max(c.length, ...rows.map((r) => String(r[c]).length))]),
  );
  const line = (r) => cols.map((c) => String(r[c]).padEnd(width[c])).join("  ");
  console.log(line(Object.fromEntries(cols.map((c) => [c, c]))));
  for (const r of rows) console.log(line(r));
}

function help() {
  console.log(`@argus-lib/captcha-cli — manage Argus site configuration

Usage:
  argus <command> [options]

Site management (shared config with the admin app + server):
  site list                         List sites (table; add --json for JSON)
  site get <sitekey>                Show one site (grouped view, masked secrets)
  site create [--fields|--json]     Create a site (sitekey+secret generated, shown once)
  site update <sitekey> [--fields] [--rotate-secret]
  site delete <sitekey>             Delete a site
  site rotate-secret <sitekey>      Rotate a site secret (shown once)
  site export / site import --file  JSON export/import (local mode, incl. secrets)
  provider list                     List provider names

Utilities:
  keygen                            Generate a master key + demo site credentials
  secret                            Print one random 32-byte base64url secret
  verify <token> [secret]           Verify a token offline
  doctor                            Check config health (DB, providers, master key)

Field flags (for create/update):
  --origins a,b        --challenges pow,slider        --ips 10.0.0.0/8,203.0.113.7
  --provider <name>    --app-id <id> --app-secret <secret> --options '<json>'
  --kid <kid>          --token-mode signed|opaque     --ttl <s> --token-ttl <s>
  --disabled true|false  --rotate-secret
  --json '<json>'      --json - (stdin)   --file <path>   (full SiteView body)

Backend:
  --db <file>          Local SQLite config DB (or env ARGUS_CONFIG_DB)  [default]
  --api <url>          Drive a running server's /admin/api/* instead
  --token <tok>        Admin token for --api (or env ARGUS_ADMIN_TOKEN)
`);
}

const argv = process.argv.slice(2);
const { flags, positional } = parse(argv);
const cmd = positional.shift() ?? "help";

switch (cmd) {
  case "keygen":
    keygen();
    break;
  case "secret":
    secretOnly();
    break;
  case "verify":
    await verify(flags, positional);
    break;
  case "site":
    await site(flags, positional);
    break;
  case "provider":
    if (positional[0] === "list") await providers(flags);
    else die("usage: argus provider list");
    break;
  case "doctor":
    await doctor(flags);
    break;
  case "help":
  case "--help":
  case "-h":
    help();
    break;
  default:
    help();
    process.exit(1);
}
