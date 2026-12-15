# Argus — Cross-platform CAPTCHA toolkit

Argus (Greek: the hundred-eyed watchdog) is an **open, self-hostable, multi-platform human-verification (CAPTCHA) toolkit**. Its core principle is *security by design, not by obscurity*: the whole backend is open source, yet it stays safe because every secret is deployed by you, every challenge answer is judged on the server, and every token is cryptographically signed.

> **New here? → [QUICKSTART.md](QUICKSTART.md)** (5 minutes).
>
> Argus is **three pieces**: deploy the **verification service** (`captcha-server/`,
> one Docker container), embed the **frontend SDK** (a `<div>` + 3 lines), and
> `import` the **verify SDK** in your backend (Node/Java/Go/PHP/…) or call the one
> `/v1/verify` gateway. Your backend verifies tokens **offline** with a shared
> `site_secret` — it never calls the service (unless you opt into the gateway).
>
> **Multi-provider:** one SDK + one verify endpoint across **Argus (self-hosted),
> Cloudflare Turnstile, Google reCAPTCHA, Tencent, Aliyun, Douyin, and any custom
> vendor** — switch per site via server-side config only. See
> [docs/multi-provider.md](docs/multi-provider.md).

- **Frontends**: Web (inline SDK), Android (Kotlin WebView), iOS (Swift WKWebView)
- **Backends (offline token verification)**: Node, PHP, Java, Go, Rust, C++, Zig, Python, Ruby
- **Challenges**: invisible PoW, slider puzzle, image click / text, behavioral trail — with auto-escalation
- **Modes**: stateless (offline `HMAC` token verify) + optional centralized (Redis, one-time tokens, risk scoring)

## Encrypted telemetry + self-hosted device fingerprint

The client encrypts its behavioural trail, signals, and device fingerprint into an
opaque `telemetry` blob via **ECIES (P-256 ECDH -> AES-256-GCM)** -- the same idea
as Tencent's `collect`/`eks`, but public-source and judged by *your* server. The
per-challenge ephemeral private key is sealed inside the ticket; only the Argus
service can decrypt. The self-hosted fingerprint (canvas/WebGL/audio/env
consistency) is scored server-side. See [docs/encrypted-telemetry.md](docs/encrypted-telemetry.md).

## Why it is safe even though the code is public

| Threat | Defense |
|---|---|
| Forge a token | `HMAC-SHA256` signed with your site `secret` — only you and the site backend hold it |
| Read the slider answer from the JSON | Answers live **only inside AES-256-GCM encrypted tickets**, never in clear JSON or URLs |
| Replay a token | Short TTL + `jti` + optional `cdata` binding; centralized mode enforces one-time use via Redis |
| Cross-site token reuse | Ticket AAD binds `sitekey`; token carries `sk`/`kid` |
| Timing attacks | constant-time comparison everywhere |

See [`docs/threat-model.md`](docs/threat-model.md) for the full model and known limits.

## Quick start

```bash
pnpm install
pnpm build
make demo          # docker compose up: argus-server + redis + demo site
# open http://localhost:5173
```

## Repository layout

Every directory below is a self-contained part of the toolkit. The `npm package`
column tells you what to install; the `dir` column is where the source lives.

| Directory | What it is | npm package | Install |
|---|---|---|---|
| `spec/` | Language-neutral protocol, JSON schemas, conformance vectors | — | — |
| `captcha-server/node-server/` | **Node API server** (Fastify, pure API): challenges, judges, tokens, `/v1/verify` gateway, sessions, providers. Ships the shared site-config module (`@argus-lib/captcha-server/config`). | `@argus-lib/captcha-server` | `npm i @argus-lib/captcha-server` |
| `captcha-server/rust-server/` | **Rust API server** (axum) — same API as the Node server, wire-compatible | — | `cd captcha-server/rust-server && cargo build -p argus-server` |
| `captcha-admin/` | Standalone **admin console** (Fastify + EJS), manages sites/providers against the shared config or a server's admin API | `@argus-lib/captcha-admin` | `npm i @argus-lib/captcha-admin` |
| `captcha-cli/` | `argus-captcha` ops CLI: site create/list/update/delete/rotate, export/import, keygen, verify | `@argus-lib/captcha-cli` | `npx @argus-lib/captcha-cli help` |
| `captcha-schema/` | Canonical SQLite config DB schema (`schema.sql` + `schema.json`), pulled by the operator CLI | — | — |
| `frontend-sdk/web-captcha/` | **Browser widget SDK** — `<argus-captcha>` element / `ArgusCaptcha`: inline "I'm human" checkbox, visible challenges open in a centered modal (no iframe, no server-side page) | `@argus-lib/captcha-web` | `npm i @argus-lib/captcha-web` |
| `frontend-sdk/android-captcha/` | Kotlin WebView shell for Android apps | (Maven/SPM, not npm) | — |
| `frontend-sdk/ios-captcha/` | Swift WKWebView shell for iOS apps | (SPM, not npm) | — |
| `backend-sdk/captcha-nodejs/` | **Node/TS crypto & token engine** (`@argus-lib/captcha-core`) + backend verify **middleware** (`verify/`, `@argus-lib/captcha-verify`) | `@argus-lib/captcha-core` · `@argus-lib/captcha-verify` | `npm i @argus-lib/captcha-core` |
| `backend-sdk/captcha-php · captcha-go · captcha-rust · captcha-python · captcha-ruby · captcha-cpp · captcha-java · captcha-zig` | **Offline token verifiers** — verify a token on your backend with only the site secret | — | copy / package per language |
| `demo/` | Runnable demo: a protected form + a site backend that verifies offline | `@argus-lib/demo-web` (private) | `make demo` |
| `docs/` | Integration, self-hosting, key-management, threat model | — | — |

**How the pieces fit:** the **browser widget** (`web/`, the `@argus-lib/captcha-web`
SDK) renders the challenge **inline in your own page** — no iframe, no widget page
served by the backend — and talks to either **API server**
(`captcha-server/node-server/` or `captcha-server/rust-server/`, same HTTP contract and wire format). Both servers are **pure API**
and read site config from one **shared SQLite file**
(`captcha-schema/schema.sql`), written by the **CLI** or the
**captcha-admin** app; config changes hot-reload into running servers. Tokens are
verified **offline** by your backend with any language port (or online via
`/v1/siteverify`). Because both servers implement the same crypto against
`spec/vectors`, a token minted by one verifies on the other.

## License

Apache-2.0. See [LICENSE](LICENSE).

## Status

| Component | State |
|---|---|
| Protocol spec + vectors | ✅ |
| `@argus-lib/captcha-core` (crypto, tokens, tickets, PoW, scoring) | ✅ 28 tests |
| `@argus-lib/captcha-server` (Fastify, 4 challenges, stateless+central) | ✅ 14 tests |
| Web SDK (iframe widget, "I'm human" flow, 4 challenge panes) | ✅ |
| Demo (protected form + offline verify) | ✅ 5 Playwright e2e |
| backends: Node · PHP · Go · Rust · Python · Ruby · C++ | ✅ pass conformance |
| backends: Java · Zig | skeleton (needs JDK17 / zig) |
| Android (Kotlin WebView) · iOS (Swift WKWebView) | ✅ code; build with SDK/Xcode |

```bash
pnpm install && make conformance    # all backends against one vector set
make demo                           # full stack at http://localhost:5174
```
