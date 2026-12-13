# Argus — Cross-platform CAPTCHA toolkit

Argus (Greek: the hundred-eyed watchdog) is an **open, self-hostable, multi-platform human-verification (CAPTCHA) toolkit**. Its core principle is *security by design, not by obscurity*: the whole backend is open source, yet it stays safe because every secret is deployed by you, every challenge answer is judged on the server, and every token is cryptographically signed.

- **Frontends**: Web (iframe widget), Android (Kotlin WebView), iOS (Swift WKWebView)
- **Backends (offline token verification)**: Node, PHP, Java, Go, Rust, C++, Zig, Python, Ruby
- **Challenges**: invisible PoW, slider puzzle, image click / text, behavioral trail — with auto-escalation
- **Modes**: stateless (offline `HMAC` token verify) + optional centralized (Redis, one-time tokens, risk scoring)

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

```
spec/        Language-neutral protocol + JSON schemas + test vectors (single source of truth)
node/        core (crypto) · cli (keygen) · server (Fastify) · backend (Node verifier)
web/         iframe widget + <argus-captcha> host SDK (reused by mobile WebViews)
android/     Kotlin WebView shell   ios/  Swift WKWebView shell
python/ ruby/ go/ rust/ php/ cpp/ java/ zig/   offline verify SDKs (one dir per language)
demo/        runnable web demo + docker compose
docs/        integration and operations guides
```

Each language is an isolated directory; all share `spec/vectors` so a token signed by
the service verifies identically everywhere (`make conformance`).

## License

Apache-2.0. See [LICENSE](LICENSE).

## Status

| Component | State |
|---|---|
| Protocol spec + vectors | ✅ |
| `@argus-captcha/core` (crypto, tokens, tickets, PoW, scoring) | ✅ 28 tests |
| `@argus-captcha/server` (Fastify, 4 challenges, stateless+central) | ✅ 14 tests |
| Web SDK (iframe widget, "I'm human" flow, 4 challenge panes) | ✅ |
| Demo (protected form + offline verify) | ✅ 5 Playwright e2e |
| backends: Node · PHP · Go · Rust · Python · Ruby · C++ | ✅ pass conformance |
| backends: Java · Zig | skeleton (needs JDK17 / zig) |
| Android (Kotlin WebView) · iOS (Swift WKWebView) | ✅ code; build with SDK/Xcode |

```bash
pnpm install && make conformance    # all backends against one vector set
make demo                           # full stack at http://localhost:5174
```
