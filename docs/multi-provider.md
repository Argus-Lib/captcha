# Multi-provider verification (one SDK, many backends)

`captcha-server` is a **unified verification gateway**. Your site talks to it
with **one SDK** and **one verify endpoint**, regardless of which verification
provider actually backs it. Switch providers via **server-side config only** — no
frontend or backend code changes.

```
Browser (one SDK) ──► captcha-server ──► { Argus | Turnstile | reCAPTCHA | Tencent | Aliyun | Douyin | … }
Business backend ──{token}──► POST captcha-server /v1/verify   (single endpoint, all providers)
```

## How it decides

Each site has a `provider` in config. The SDK queries `GET /v1/providers/:sitekey`
and renders accordingly:

| `provider` | SDK renders | Verify path |
|---|---|---|
| `argus` (default) | Argus iframe widget (slider/image/PoW/behavior) | offline HMAC token OR opaque one-time |
| `turnstile` | Cloudflare Turnstile widget | `/v1/verify` → Cloudflare siteverify |
| `recaptcha` | Google reCAPTCHA widget | `/v1/verify` → Google siteverify (+ optional minScore) |
| `tencent` | Tencent TCaptcha | `/v1/verify` → DescribeCaptchaResult (needs SDK + creds) |
| `aliyun`/`douyin`/… | vendor script (renderer pluggable) | `/v1/verify` (adapter pluggable) |

## Configure (server-side only)

```jsonc
{
  "sites": {
    "ark_live_acme": {
      "kid": "k_2026_01",
      "secret": "${ACME_SITE_SECRET}",          // also authenticates /v1/verify callers
      "provider": "turnstile",
      "providerConfig": {
        "siteKey": "0x4AAA...",                  // PUBLIC — sent to the browser
        "secretKey": "${TURNSTILE_SECRET}"       // server-only
      },
      "allowedOrigins": ["https://acme.example.com"],
      "challenges": ["behavior", "pow", "slider", "image"]  // ignored for 3rd-party
    },
    "ark_live_shop": {
      "kid": "k_2026_01",
      "secret": "${SHOP_SITE_SECRET}",
      "provider": "argus"                        // self-hosted (default)
    }
  }
}
```

Switching a site from Argus to Turnstile = change `provider` + `providerConfig`
and restart. Frontend/backend unchanged.

## Frontend — same code for every provider

```js
import { ArgusCaptcha } from "https://captcha.example.com/v1/widget/index.js";
const cap = new ArgusCaptcha({ sitekey: "ark_live_acme", endpoint: "https://captcha.example.com" });
cap.mount(document.getElementById("captcha"));
const { token } = await cap.execute();          // works for Argus AND Turnstile AND …
await fetch("/api/submit", { method: "POST", headers: cap.authHeaders() });
```

The SDK fetches `/v1/providers/ark_live_acme` → sees `provider:"turnstile"` →
loads Turnstile's script and renders its widget instead of the Argus iframe. Your
page code doesn't change.

## Backend — one verify call for every provider

```bash
curl -X POST https://captcha.example.com/v1/verify \
  -H 'content-type: application/json' \
  -d '{"sitekey":"ark_live_acme","token":"<token>","secret":"<site secret>"}'

# → { "success": true, "provider": "turnstile", "risk": 0 }
# → { "success": true, "provider": "argus", "challenge": "slider", "risk": 12 }
```

The verify SDK middleware (`@argus-lib/captcha-verify`, and all language ports)
already calls `/v1/verify` for opaque/proxy mode — so the business backend uses
**one** integration for every provider.

## Adding a new provider

A provider adapter is small — implement `verify(token, config) → {success, codes?, risk?}`
and `widget(config) → {scriptUrl, siteKey}`:

```ts
import { registerProvider } from "@argus-lib/captcha-server";
registerProvider({
  name: "myvendor",
  widget: (cfg) => ({ provider: "myvendor", scriptUrl: "https://vendor/widget.js", siteKey: cfg.siteKey, selfHosted: false }),
  verify: async (token, cfg) => {
    const r = await fetch(`https://vendor/verify?secret=${cfg.secretKey}&token=${token}`);
    const j = await r.json();
    return { success: j.ok, provider: "myvendor", codes: j.error ? [j.error] : undefined };
  },
});
```

Client side, register a renderer if the vendor has a JS widget (Turnstile and
reCAPTCHA renderers are built in):

```ts
import { registerVendorRenderer } from "@argus-lib/captcha-web";
```

## Honest notes

- Third-party tokens are **opaque** — the gateway can't inspect them, only proxy
  the vendor's `siteverify` response (and optionally map a score to risk, e.g.
  reCAPTCHA v3).
- Tencent/Aliyun/Douyin need each vendor's signed API + credentials; the adapters
  return an explicit `*_ADAPTER_NOT_CONFIGURED` / `TENCENT_SDK_REQUIRED` rather
  than a false pass until wired.
- Argus (self-hosted) remains fully offline-verifiable and is the only provider
  where you control the challenge, answer secrecy, and behavior scoring.
