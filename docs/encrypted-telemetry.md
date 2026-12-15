# Encrypted telemetry (ECIES) — self-hosted "collect"

The Argus analogue of Tencent's `collect`/`eks`, but **public-source, self-judged,
no vendor**. The client encrypts its behavioural trail + signals + device
fingerprint into an opaque `telemetry` blob; only the Argus server (holding the
challenge's ephemeral private key) can decrypt it.

## Why

Encrypting client-collected telemetry does **not** prove it wasn't fabricated (the
client holds the shared secret). Its value:

1. **Hides field structure** — a robot can't see exactly what is measured or how
   it's shaped, raising the cost of targeted spoofing (same motivation as Tencent
   encrypting `collect`).
2. **AEAD integrity** — GCM tag detects tampering.
3. **Forward-secret, one-time** — a fresh ephemeral key per challenge.

The **real** anti-bot line remains server-side behavioural scoring (speed CV,
straightness, dwell) + fingerprint consistency + rate limits.

## Scheme (ECIES over P-256 → AES-256-GCM)

Per challenge the server generates an ephemeral P-256 keypair:
- **private** `tk` → sealed inside the encrypted ticket (client never sees it);
- **public** → returned in `payload.telemetry = { pub, enc: "ecies-p256" }`.

Client (per submission, fresh ephemeral key `c`):
```
shared = ECDH(c, serverPub)
key    = HKDF-SHA256(shared, info="argus/telemetry/v1")   // 32B
iv     = randomBytes(12)
ct     = AES-256-GCM(key, iv, JSON{trail, signals, fingerprint, ts})
telemetry = "argus.tm.v1." + b64url( clientPub(65) ‖ iv(12) ‖ ct+tag )
```
Server:
```
serverPriv = ticket.tk
shared = ECDH(serverPriv, clientPub)   // same shared secret
key    = HKDF(...);  bundle = GCM-open(iv, ct) → {trail, signals, fingerprint}
```

## What the fingerprint captures (self-hosted, no TDC)

`frontend-sdk/web-captcha/src/fingerprint.ts` reads documented browser APIs only:
`ua, platform, languages, hardwareConcurrency, deviceMemory, devicePixelRatio,
touchSupport, webdriver, timezone, canvas-hash, webgl vendor/renderer, audio-hash`.

Server scores consistency (`fingerprintRisk`, `core/scoring/behavior.ts`):
webdriver (+40), software WebGL like SwiftShader (+30), mobile-UA/desktop-platform
mismatch (+20), etc. `>= 50` escalates the challenge to PoW.

## Backward compatibility

If `payload.telemetry` is absent (legacy/test clients), the client sends plaintext
`trail`/`signals` and the server reads those. Encrypted path always wins when present.

## Legal note

This is a **clean-room** reimplementation of the *concept* (encrypt behavioural
telemetry, judge server-side). No Tencent/TDC code, keys, or algorithms were
copied. The device fingerprint uses only public browser APIs.
