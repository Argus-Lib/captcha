# Admin config UI + SQLite storage

Captcha-server can persist per-site + per-provider configuration in **SQLite**
(sql.js / WASM — zero native build) and expose an **internal admin page** to
manage it. Each site's provider credentials (`appId`/`appSecret`/`host`/options)
are **entered by the operator** — nothing is auto-generated.

## Enable

```bash
export ARGUS_CONFIG_DB=/data/argus.sqlite     # SQLite file (or omit for in-memory)
export ARGUS_ADMIN_TOKEN=<long-random-token>  # enables /admin + /admin/api
node dist/main.js
```

Open `http://your-host:8080/admin`, enter the admin token, and manage sites.

- `ARGUS_CONFIG` / `ARGUS_SITE_*` env sites are the **bootstrap**; SQLite rows are
  **merged over** them at boot (DB wins for the same sitekey). With only an admin
  token + DB, the service boots with zero env sites and you create them in the UI.

## What you configure per site

| Field | Notes |
|---|---|
| Sitekey | identifier (e.g. `ark_live_shop`) |
| Site secret | Argus token-signing secret (`ars_live_*`); also authenticates `/v1/verify` |
| KID | key id for rotation |
| Provider | `argus` \| `turnstile` \| `recaptcha` \| `tencent` \| `aliyun` \| `douyin` \| custom |
| Token mode | `signed` (offline) / `opaque` (online one-time) |
| Allowed origins | comma list, `*` = any |
| Challenges | which Argus challenges are enabled (for `argus` provider) |
| **Provider SiteKey / appId** | the vendor's **public** key (e.g. Turnstile site key, Tencent appId) |
| **Provider SecretKey / appSecret** | the vendor's **secret** (server-side only) |
| **Provider Host** | optional vendor API base URL (for self-hosted / regional endpoints) |
| Provider options | JSON (e.g. reCAPTCHA `{"minScore":0.5}`, Tencent `{"secretId":"...","secretKey":"..."}`) |

Secrets are **redacted** in list responses (`••••••abcd`); leaving a masked value
unchanged keeps the stored secret.

## Admin API (all require header `x-argus-admin: <token>`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/api/providers` | list provider names |
| GET | `/admin/api/sites` | list sites (secrets redacted) |
| GET | `/admin/api/sites/:id` | one site |
| PUT | `/admin/api/sites/:id` | create/replace a site |
| DELETE | `/admin/api/sites/:id` | delete a site |

## Security

- `/admin` and `/admin/api/*` are **disabled entirely when `ARGUS_ADMIN_TOKEN` is unset**.
- Store the SQLite file on a private volume; it contains site secrets (plaintext
  columns). Restrict filesystem access. For stronger at-rest protection, mount an
  encrypted volume or leave secrets in env (`${ENV}`) instead.
- Put the admin page behind your network boundary / VPN; it is an internal tool.
- Provider `host` lets you point a provider at a self-hosted/regional endpoint —
  configure only trusted hosts.
