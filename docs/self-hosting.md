# Self-hosting

## Deployment shapes

Argus runs as a single Fastify service. You can deploy it two ways:

1. **Standalone** — `node server/dist/main.js` behind a TLS proxy (nginx/Caddy). The site's `<script>`/iframe points at it.
2. **Embedded library** — `import { createArgusPlugin } from "@argus-lib/captcha-server"` and `app.register(...)` inside your own Fastify app. Same routes, no separate process; the site secret never leaves your app.

## Modes

| Mode | Trigger | Guarantees |
|---|---|---|
| stateless | default | offline token verify; no Redis; horizontal scale |
| central | `ARGUS_REDIS_URL` set (or `ARGUS_MODE=central`) | one-time tokens, distributed rate limits, risk profile |

`ARGUS_MODE=auto` (default) picks central iff `ARGUS_REDIS_URL` is present.

## Environment

| Var | Meaning |
|---|---|
| `ARGUS_MASTER_KEY` | **required**, base64url 32 bytes |
| `ARGUS_CONFIG` | path to a JSON config (supports `${ENV}` expansion) |
| `ARGUS_PUBLIC_URL` | public base URL used in asset/widget links |
| `ARGUS_MODE` | `auto` \| `stateless` \| `central` |
| `ARGUS_REDIS_URL` | enables central mode |
| `ARGUS_POW_BITS` | default PoW difficulty (default 20, cap 24) |
| `ARGUS_TRUST_PROXY` | trust `X-Forwarded-For` (default true behind a proxy) |
| `ARGUS_TEST_MODE` | `1` enables `/__test/solve` — **never in prod** |
| `ARGUS_PORT` / `PORT` | listen port (default 8080) |

Single-site convenience envs: `ARGUS_SITEKEY`, `ARGUS_SITE_SECRET`, `ARGUS_KID`, `ARGUS_ALLOWED_ORIGINS` (comma list, `*` for any).

## Reverse proxy

Run behind TLS. Make sure the proxy sets `X-Forwarded-For` and you keep `trustProxy: true` so **rate limits key on the real client IP**, not the proxy's.

```nginx
location / {
  proxy_pass http://127.0.0.1:8080;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Security headers

The service ships `helmet` with a strict CSP for the API. The widget files under `/v1/widget/*` are intentionally embeddable by any site (`frame-ancestors *`, `Access-Control-Allow-Origin: *`) because they contain **no secrets** and their per-site origin is enforced server-side on `challenge/init` via `embedOrigin`. Do not add `X-Frame-Options: DENY` to those paths — it would break embedding.

## CORS

- `/v1/widget/*` — `Access-Control-Allow-Origin: *` (public static SDK, importable cross-origin).
- API (`/v1/challenge/*`) — called **same-origin** by the widget iframe (it is served by the service), so no CORS needed. The embedding site's origin is validated by `embedOrigin` (from `document.referrer`, browser-set).

## Rate limits (defaults, adjustable per site)

- `challenge/init`: 20/min/IP
- `challenge/answer`: 10/min/IP
- failures per IP+sitekey: 5 / 10 min (reset on success)
- per-ticket answer attempts: capped, then escalation

## Tuning risk vs. friction

- Raise `ARGUS_POW_BITS` / per-site `difficulty.powBits` for more cost per solve.
- Sites choose which challenges to enable (`challenges: [...]`) and an `auto` escalation ladder.
- Site backends can reject tokens above a risk threshold (`claims.rs`).

## Health & observability

- `GET /v1/healthz`, `GET /v1/readyz` (pings Redis in central mode).
- Logs are `pino` JSON; `ticket`, `token`, `secret`, `masterKey` are redacted.
