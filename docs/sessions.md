# Sessions (backend-opened verification flow)

Recommended for the strictest integration: the **business backend** opens a
session, the **frontend** runs the challenge *inside* that session, then the
**backend** confirms it (one-time). The human's identity-verification is bound to
a backend-initiated flow, so a bare token can't be lifted and reused elsewhere.

```
Backend ──secret──► POST /v1/session                → { sessionId, clientToken, provider, widget }
Frontend ──ct─────► GET  /v1/session/:id            → { provider, widget, status }
Frontend          (solves challenge / vendor widget) → POST /v1/session/:id/complete { clientToken, token }
Backend ──secret──► POST /v1/session/:id/verify     → { success, provider, challenge?, risk? }  (one-time)
```

## Endpoints

| Method | Path | Caller | Auth | Purpose |
|---|---|---|---|---|
| POST | `/v1/session` | backend | site `secret` | open a session (returns `sessionId` + `clientToken`) |
| GET | `/v1/session/:id?ct=` | frontend | `clientToken` (`ct`) | confirm session, learn provider + widget |
| POST | `/v1/session/:id/complete` | frontend | `clientToken` | submit solved token; marks completed |
| POST | `/v1/session/:id/verify` | backend | site `secret` | consume once → success/claims |

Sessions are single-use on `verify`, expire in 300s, and the stored record holds
only a hash of the client token (not the token itself).

## Backend

```ts
// open a session for a form submission
const s = await fetch(`${CAPTCHA}/v1/session`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ sitekey: "ark_live_acme", secret: process.env.ARGUS_SITE_SECRET, cdata: orderId }),
}).then(r => r.json());
// s → { sessionId, clientToken, provider, widget }
// render the frontend with sessionId + clientToken (e.g. embed in the page)

// …after the form is submitted and the frontend completed the session…
const v = await fetch(`${CAPTCHA}/v1/session/${s.sessionId}/verify`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ secret: process.env.ARGUS_SITE_SECRET }),
}).then(r => r.json());
if (!v.success) reject("captcha not completed");
```

## Frontend

```js
const { ArgusCaptcha } = await import("https://captcha.example.com/v1/widget/index.js");
const cap = new ArgusCaptcha({
  sitekey: "ark_live_acme",
  endpoint: "https://captcha.example.com",
  sessionId: session.sessionId,
  clientToken: session.clientToken,   // passed from your page (rendered by the backend)
});
cap.mount(document.getElementById("captcha"));
await cap.execute();                  // completes the session on success
```

The SDK queries `/v1/session/:id?ct=…`, sees the provider, and loads the right
widget (Argus iframe, or Turnstile/reCAPTCHA/…). On success it calls
`/complete` automatically; your backend then calls `/verify`.

## When to use sessions vs. plain tokens

| Use… | When |
|---|---|
| **plain token** (+ offline verify / header middleware) | Simple "was a human here" gate; lowest latency; offline verify possible. |
| **session** | Bind verification to a backend-initiated action (e.g. a specific signup/order); strictest anti-reuse; works uniformly across all providers. |

Both are supported; pick per route. Sessions are the natural fit for the
**multi-provider gateway** because the provider is chosen at session open and the
frontend just follows.
