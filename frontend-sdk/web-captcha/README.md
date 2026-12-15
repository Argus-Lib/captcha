# Argus web widget SDK (`@argus-lib/captcha-web`)

A standalone browser SDK that renders the CAPTCHA **inline in your own page** —
no iframe, no separate widget page served by the backend. The "I'm human"
checkbox renders inline; visible challenges (slider / image / pow) open in a
centered modal dialog over the host page (closable with × or Escape). All
display options (`theme`, `language`, `challenge`, `cdata`) are set on the client. The API server
(node or rust) is pure API; the SDK is the entire frontend.

## Load

From npm:

```js
import { ArgusCaptcha } from "@argus-lib/captcha-web";
```

or from a `<script>` tag (auto-registers the `<argus-captcha>` element and sets
`window.ArgusCaptcha`). The bundle inlines its styles.

## Use

```html
<div id="captcha"></div>
<script>
  const cap = new ArgusCaptcha({
    sitekey: "ark_live_xxx",
    endpoint: "https://captcha.example.com", // your Argus API server
    theme: "auto",        // "light" | "dark" | "auto"
    language: "en",       // "en" | "zh"
    challenge: "auto",    // "auto" | "pow" | "slider" | "image" | "behavior"
    onSuccess: (r) => { document.getElementById("_t").value = r.token; },
    onError: (e) => console.warn(e.code, e.message),
  });
  cap.mount(document.getElementById("captcha"));
  // optional: cap.execute() to start programmatically
</script>
```

Or declaratively:

```html
<argus-captcha sitekey="ark_live_xxx" endpoint="https://captcha.example.com"></argus-captcha>
<script>
  document.querySelector("argus-captcha")
    .addEventListener("success", (e) => console.log(e.detail.token));
</script>
```

`execute()` resolves with a token. Attach it to your backend request via
`cap.authHeaders()` (sets `X-Argus-Token`) or a hidden input, then verify on your
backend with the offline SDK or `POST /v1/siteverify`.

## Third-party providers

`GET /v1/providers/:sitekey` tells the SDK which provider backs the site. For
`argus` it renders the inline checkbox + modal challenge above; for `turnstile`/`recaptcha` it
loads and renders the vendor widget in the same container. The business backend
verifies via the unified `POST /v1/verify` gateway.

## Notes

- The SDK self-hosts its template — it never asks the API server to serve a page.
- `embedOrigin` can be passed explicitly if `document.referrer` is unreliable for
  the per-site `allowedOrigins` check.
- Build with `pnpm --filter @argus-lib/captcha-web build` → `dist/index.js`.
