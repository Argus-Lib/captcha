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

- **Frontends**: Web (iframe widget), Android (Kotlin WebView), iOS (Swift WKWebView)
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
| `node/core/` | Crypto & token engine: sign/verify tokens, AES-GCM tickets, PoW, scoring | `@argus-lib/captcha-core` | `npm i @argus-lib/captcha-core` |
| `captcha-server/` | The Argus verification **service** (Fastify): challenges, judges, signs tokens, **unified `/v1/verify` gateway** for all providers | `@argus-lib/captcha-server` | `npm i @argus-lib/captcha-server` |
| `node/cli/` | `argus-captcha` command to generate keys / verify config | `@argus-lib/captcha-cli` | `npx @argus-lib/captcha-cli keygen` |
| `node/verify/` | Business-backend verify **middleware** (header token + routes) | `@argus-lib/captcha-verify` | `npm i @argus-lib/captcha-verify` |
| `web/` | Browser widget — `<argus-captcha>` element + iframe (also used by mobile WebViews) | `@argus-lib/captcha-web` | `npm i @argus-lib/captcha-web` |
| `android/` | Kotlin WebView shell for Android apps | (Maven/SPM, not npm) | — |
| `ios/` | Swift WKWebView shell for iOS apps | (SPM, not npm) | — |
| `python/ ruby/ go/ rust/ php/ cpp/ java/ zig/` | **Offline token verifiers** — verify a token on your backend with only the site secret, one isolated directory per language | — | copy / package per language |
| `demo/` | Runnable demo: a protected form + a site backend that verifies offline | `@argus-lib/demo-web` (private) | `make demo` |
| `docs/` | Integration, self-hosting, key-management, threat model | — | — |

**How the pieces fit:** `web/` (browser) talks to `captcha-server/` (the service), which
uses `node/core/` to mint tokens. Your backend then verifies the token **offline**
with any `python/ ruby/ go/ rust/ php/ cpp/ java/ zig/` port — no call back to the
service. All ports share `spec/vectors`, so a token verifies identically everywhere
(`make conformance`).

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
