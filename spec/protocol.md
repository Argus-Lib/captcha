# Argus protocol (v1)

## Roles

```
   Client (browser / app)            Argus service                Site backend
   ─────────────────────            ──────────────               ────────────
   holds: sitekey                   holds: masterKey,            holds: site secret
                                    every site secret            (offline verify)
        │                                  │                            │
        │ 1. POST /v1/challenge/init       │                            │
        ├─────────────────────────────────▶│                            │
        │ 2. { ticket, payload(public) }   │                            │
        │◀─────────────────────────────────┤                            │
        │ 3. user solves → POST /answer    │                            │
        ├─────────────────────────────────▶│  judge server-side         │
        │ 4. { token }  (signed)           │                            │
        │◀─────────────────────────────────┤                            │
        │ 5. submit form with token        │                            │
        ├──────────────────────────────────┼───────────────────────────▶│
        │                                  │        offline verifyToken │
        │                                  │        (HMAC + claims)      │
```

The client **never** sees the master key or any site secret. The site backend **never** needs to call Argus to verify a token (stateless mode).

## Modes

| Mode | Trigger | One-time token | Rate limit | Anti-replay |
|---|---|---|---|---|
| `stateless` (default) | no Redis configured | no (TTL-bound) | in-process | TTL + `jti` + optional `cdata` + optional local `replayStore` |
| `central` | `ARGUS_REDIS_URL` set (or `ARGUS_MODE=central`) | yes (Redis `SET NX`) | distributed | Redis `jti` consumption + risk profile |
| `auto` | default value of `ARGUS_MODE` | per above | per above | per above |

Both modes share the **identical** token/ticket wire format and API shape. Only the guarantees differ.

## Endpoints

### `POST /v1/challenge/init`

Request:

```json
{
  "sitekey": "ark_live_demo",
  "type": "auto",
  "variant": "grid",
  "cdata": "order:9f31c2",
  "client": { "id": "c_0123456789abcdef0123456789abcdef" },
  "riskHint": 0
}
```

- `type`: `auto` | `pow` | `slider` | `image` | `behavior`. `auto` resolves to `behavior` (invisible gate) and may escalate in the answer response.
- `variant`: only for `image` — `grid` | `text`.
- Origin/Referer must be in the site's `allowedOrigins`.
- Rate limited per IP+sitekey.

Response (success):

```json
{
  "ok": true,
  "type": "slider",
  "ticket": "argus.ch.v1....",
  "expiresAt": 1765600120,
  "mode": "s",
  "payload": { "backgroundUrl": "/v1/asset/argus.as.v1....png", "pieceUrl": "...", "width": 320, "height": 160, "pieceSize": 48, "pieceY": 72, "track": "horizontal" },
  "requestId": "req_...."
}
```

`payload` carries **only public** challenge parameters. The answer is inside the opaque `ticket`.

### `POST /v1/challenge/answer`

Request:

```json
{
  "sitekey": "ark_live_demo",
  "ticket": "argus.ch.v1....",
  "client": { "id": "c_...", "ua": "...", "dpr": 2 },
  "answer": { "x": 182 },
  "trail": [ { "x": 0, "y": 0, "t": 0 }, { "x": 3, "y": 1, "t": 16 } ],
  "signals": { "visibilityChanges": 0, "focusEvents": 2, "keyEvents": 0, "durationMs": 1830 }
}
```

Response (success) — **the token is issued here, there is no separate mint endpoint** (prevents "get a token without solving"):

```json
{ "ok": true, "token": "argus.v1....", "expiresAt": 1765600300, "challenge": "slider", "risk": 18, "requestId": "req_..." }
```

Response (failure — always HTTP 200 with `ok:false` so the widget can branch cleanly; transport errors use 4xx/5xx):

```json
{ "ok": false, "error": { "code": "ARGUS_ANSWER_INCORRECT", "message": "offset too far", "retryable": true, "attemptsLeft": 1 }, "requestId": "req_..." }
```

Escalation (behavioral score too low) — includes the next challenge:

```json
{ "ok": false, "error": { "code": "ARGUS_RISK_TOO_HIGH", "retryable": true }, "next": { "type": "pow", "ticket": "argus.ch.v1....", "payload": { "algorithm": "sha256", "challenge": "....", "difficultyBits": 22 } } }
```

### `POST /v1/siteverify` (optional, online)

An HTTP wrapper around the same `verifyToken` used by offline SDKs. Useful for debugging, for backends without an offline SDK, or for central-mode one-time enforcement.

Request:

```json
{ "secret": "ars_live_...", "response": "argus.v1....", "sitekey": "ark_live_demo", "cdata": "order:9f31c2", "clientId": "c_...", "remoteip": "203.0.113.7" }
```

Response:

```json
{ "success": true, "challenge": "slider", "risk": 18, "issuedAt": 1765600000, "expiresAt": 1765600300, "jti": "..." }
```

or `{ "success": false, "codes": ["TOKEN_EXPIRED"] }`.

### `GET /v1/asset/:token.png`

Path param is the opaque asset token (`argus.as.v1....`). Response `image/png`, `Cache-Control: private, max-age=<ttl>`. Invalid/expired → 404 `ARGUS_ASSET_INVALID`.

### `GET /v1/healthz` · `GET /v1/readyz`

Plain `200 ok` when the process is up; `readyz` also pings the store in central mode.

## Parameter defaults

| Parameter | Default | Cap |
|---|---|---|
| Ticket TTL | 120 s | 300 s |
| Token TTL | 300 s | 900 s |
| Clock skew tolerance | 60 s | — |
| PoW difficulty | 20 bits | 24 bits (risk +0..+4) |
| Failures per ticket | 1 | — |
| Failures per IP+sitekey | 5 / 10 min | — |
| init rate | 20 / min / IP, 60 / min / clientId | burst 10 |
| answer rate | 10 / min / IP | — |

## Challenge state machine (`auto`)

```
behavior (invisible) ──score≥70──▶ PASS (token)
        │ score 40-70
        ▼
       pow (difficulty += risk) ──pass──▶ PASS
        │ fail / still low
        ▼
   slider  ──or──  image  ──pass──▶ PASS
        │ fail repeatedly
        ▼
   ARGUS_TOO_MANY_FAILURES (cooldown)
```

Each escalation issues a **fresh ticket**; in central mode the previous ticket `jti` is consumed immediately.
