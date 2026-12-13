# Web integration

## Load the SDK

Serve it yourself or import directly from the Argus service:

```html
<script type="module">
  import { ArgusCaptcha } from "https://captcha.example.com/v1/widget/index.js";
</script>
```

## Mount + execute

```html
<div id="captcha"></div>
<form id="f">
  <input id="captcha-token" type="hidden" name="argus-token" />
</form>
<script type="module">
  import { ArgusCaptcha } from "https://captcha.example.com/v1/widget/index.js";
  const cap = new ArgusCaptcha({
    sitekey: "ark_live_acme",
    endpoint: "https://captcha.example.com",
    cdata: "checkout:order-123",      // optional: bind to your session/order
    challenge: "auto",                // or pow | slider | image | behavior
    theme: "auto", language: "en",
    onSuccess: (r) => {
      document.querySelector("#captcha-token").value = r.token;
      document.querySelector("#submit").disabled = false;
    },
    onError: (e) => console.error(e.code, e.message),
  });
  cap.mount(document.querySelector("#captcha"));
  await cap.execute();                // shows the "I'm human" checkbox
</script>
```

## Custom element form

```html
<argus-captcha sitekey="ark_live_acme" endpoint="https://captcha.example.com"></argus-captcha>
<script type="module">
  import "https://captcha.example.com/v1/widget/index.js"; // auto-registers
  document.querySelector("argus-captcha")
    .addEventListener("success", (e) => console.log(e.detail.token));
  document.querySelector("argus-captcha").execute();
</script>
```

## Flow

1. User clicks **I'm human** → widget runs an invisible behavioral check.
2. If confident → green check, token issued.
3. If not → escalates **in place** to PoW → slider/image.
4. `onSuccess` fires with `{ token, expiresAt, challenge, risk }`.

## The token

Send `token` to your backend with the form. Verify it **offline** with your site secret (see [backend-*.md](.)). It is valid for `expiresAt` (default 5 min). Pass `cdata` to the same value on both sides to bind the token to a session/order.

## Security notes

- The widget runs in a sandboxed cross-origin iframe; the host page cannot read challenge internals.
- No secrets are ever shipped to the browser.
- `endpoint` must be the same origin configured as the site's `publicUrl`; the service checks the embedding origin on init.
