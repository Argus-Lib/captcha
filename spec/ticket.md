# Argus tickets & assets (v1) — AEAD "do not reveal the answer"

A **challenge ticket** is an encrypted blob the server hands to the client at `challenge/init`. It carries the *answer* to the challenge plus session metadata, sealed with AES-256-GCM so that **even though the server source is public, nobody without the master key can derive the slider offset, the clicked cells, or the PoW nonce** from the bytes in the JSON.

## Wire format

```
argus.ch.v1.<iv_b64url>.<ciphertext_with_tag_b64url>     (challenge ticket)
argus.as.v1.<iv_b64url>.<ciphertext_with_tag_b64url>     (asset token)
```

- A ticket splits into **5** dot-separated segments: `["argus","ch","v1", iv, ciphertext]` (asset: `["argus","as","v1", iv, ciphertext]`). The 3-segment literal prefix contains dots.
- `iv` is 12 random bytes, base64url-no-pad.
- `ciphertext_with_tag` is base64url-no-pad of `ciphertext || GCM_tag(16B)`.

## Algorithm

- Cipher: **AES-256-GCM**.
- Key derivation: `key = HKDF-SHA256( masterKey, salt="", info=<label>, length=32 )`.
- Labels:
  - challenge ticket → `argus/ticket/v1`
  - asset token → `argus/asset/v1`
  - client-binding → `argus/client-bind/v1`
- **AAD** (associated data, authenticated but not encrypted):
  - challenge ticket → ASCII `argus.ch.v1|<sitekey>|<type>` (e.g. `argus.ch.v1|ark_live_demo|slider`)
  - asset token → ASCII `argus.as.v1|<sitekey>`
- The AAD binds the ticket to a sitekey and challenge type, so a ticket minted for site A / type `pow` cannot be replayed as site B / type `slider` (decryption fails).

### HKDF

The server derives subkeys from a single 32-byte `ARGUS_MASTER_KEY` with HKDF-SHA256 (RFC 5869), `salt=""` (32 zero bytes), `info` = the label above. The master key itself is **never** used directly as a cipher key and **never** leaves the Argus process.

## Challenge ticket plaintext

JSON, UTF-8, sealed inside the ciphertext:

```json
{
  "v": 1,
  "sk": "ark_live_demo",
  "ch": "slider",
  "jti": "8f3a...",          // base64url 16B — one-time key (central mode)
  "iat": 1765600000,
  "exp": 1765600120,          // ticket TTL, default +120s, max +300s
  "risk": 0,                  // inbound risk hint 0-100
  "attempts": 0,             // wrong answers so far
  "ans": { "x": 182, "tol": 6 },   // ← the secret answer, ONLY inside ciphertext
  "seed": "a1b2c3d4..."       // 16B hex, deterministic render seed
}
```

`ans` shape varies by challenge — see [`challenges/`](challenges/). **No field of `ans` is ever echoed to the client.** The client only ever sees the opaque `ticket` string plus the public `payload` (image URLs, dimensions, prompt).

## Asset token plaintext

```
{ "v":1, "sk":"ark_live_demo", "ch":"slider", "seed":"a1b2c3...", "w":320, "h":160, "variant":"bg", "exp": 1765600060 }
```

The image URL is `GET /v1/asset/argus.as.v1.<iv>.<ct>.png`. The server decrypts, renders deterministically from `seed`, and streams a PNG. Because **only the seed is in the token (encrypted) and the coordinates are not in any URL**, fetching the image does not reveal the answer numerically — the puzzle piece gap is visually present only in the pixels, which is inherent to the slider interaction.

> The URL contains **only ciphertext**. There is no `?x=` or `?cell=` parameter to inspect.

## Determinism

Rendering is a pure function `render(seed, type, variant) -> PNG`. The same seed always produces the same image, so any server replica can serve an asset without shared storage. Use a seeded PRNG (`mulberry32(seedInt)` or equivalent), never `Math.random()`/`crypto.random` during render.

## Limits & honesty

- Tickets are **self-authenticating**, not one-time, in stateless mode. A ticket reused within its TTL re-checks the same answer. The server enforces `attempts` via the encrypted counter only in central mode; in stateless mode a client can re-answer freely, but every answer is still checked server-side and rate-limited per IP.
- Enable `central` mode for hard one-time semantics (`SET NX` on ticket `jti` and token `jti`).
