# Argus threat model

> **Premise:** the entire Argus backend is open source. Security must therefore come from **keys, cryptography, and server-side judging — never from hiding code**. This document states what Argus defends against, how, and — honestly — what it does not.

## Assets

| Asset | Where it lives | Compromise impact |
|---|---|---|
| `ARGUS_MASTER_KEY` (32 bytes) | Argus service process only | Can decrypt all challenge tickets/assets → answers extractable |
| Site `secret` (`ars_*`, 32 bytes) | Argus service + the site backend | Can **forge tokens** for that site |
| `sitekey` (`ark_*`) | Public | none (identifier) |
| Challenge answer (slider x, cells, text, PoW nonce) | Inside AEAD-encrypted ticket | reveals one answer (per-ticket) |
| Issued token | Client → site backend | a bearer credential for one verification |

## Threat → defense

| Threat | Defense | Where |
|---|---|---|
| Forge a token without solving | HMAC-SHA256 over the payload with the site secret; constant-time compare | `spec/token.md`, every backend |
| Read the answer from the wire | Answer lives **only** in AES-256-GCM ciphertext (ticket `ans`) | `spec/ticket.md` |
| Reuse a ticket across sites/types | Ticket AAD binds `argus.ch.v1|<sitekey>|<type>` → wrong site/type fails decryption | `ticket.ts` |
| Replay a token | Short TTL + `jti`; central mode consumes `jti` (Redis `SET NX`); `cdata` binding | `siteverify.ts` |
| Cross-site token theft | Token carries `sk`; site backend passes its `sitekey` → `TOKEN_WRONG_SITEKEY` | `token.ts` |
| Bind token to a form/session | `cdata` → `cd = b64url(sha256(cdata))`; site sends `cdata` to verify | `token.ts` |
| Timing side-channels | constant-time compare for signatures, client binding, text answers | all backends |
| Batch enumeration / brute force | per-IP + per-client rate limits; per-ticket answer cap; PoW cost; escalation | `challenge.ts` |
| Automated slider solve (teleport) | trail feature analysis (sample count, dt variance, duration, reversals, straightness) → hard reject / escalate | `scoring/trail.ts` |
| Automated behavior spoof | rule-based device-coherence + timing features; risk score in token | `scoring/behavior.ts` |
| Asset URL tampering | asset token is AEAD-sealed; tamper → 404 | `asset.ts` |
| Pull the answer from asset bytes | asset token holds only a render **seed**; coordinates are never in any URL. The gap is visually present (inherent to sliders) | `render/` |

## Explicit non-goals / known limits

1. **A CAPTCHA is a cost-raiser, not a cryptographic wall.** The client necessarily *knows the answer* (it solved the challenge). A determined attacker with real image/CV capability and compute can solve most challenge types. Argus raises the **cost** and forces automation to *look human*, which combined with rate limits and risk scoring makes bulk abuse uneconomic. Do not rely on it as your only defense against a targeted adversary.

2. **Stateless tokens are not one-time-use.** Offline verification (Turnstile-style) cannot detect replay; it relies on short TTL + `cdata` binding + optional local replay store. For strict one-time semantics, run **central** mode (Redis `jti` consumption) or call `/v1/siteverify` online.

3. **Client-collected signals are forgeable.** `trail`, `signals`, `ua`, `dpr` all come from the client. The behavioral score makes spoofing *harder and more expensive*, not impossible. Treat `rs` (risk) as advisory; enforce your own policy threshold.

4. **The iframe trust boundary is the site.** Argus isolates the widget from the embedding page (cross-origin). It assumes the embedding site itself is the site operator; it does not defend the site against its own XSS beyond keeping challenge state server-side.

5. **Mobile apps are not attested.** v1 does not integrate Play Integrity / App Attest. A rooted/modified device can run the WebView widget. Device attestation is a planned v2 layer.

6. **Master key compromise is total.** If `ARGUS_MASTER_KEY` leaks, all in-flight tickets are decryptable and all site secrets must be considered suspect. Rotate the master key and all site secrets. Keep it in a secret manager; never in config files or logs (Argus redacts it from logs).

## Key hygiene

- Generate with `npx @argus-lib/captcha-cli keygen` (or `openssl rand`).
- Inject via env / mounted file with `${ENV}` expansion — **never** commit secrets (CI runs `gitleaks`).
- Rotate site secrets with overlapping `kid`s: add new kid to both service and site, switch issuance, retire old kid after `max token TTL`.
- The master key never leaves the Argus process; subkeys are HKDF-derived with domain-separated labels (`argus/ticket/v1`, `argus/asset/v1`, `argus/client-bind/v1`).
