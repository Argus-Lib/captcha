# Quick start

## 1. Generate keys

```bash
npx @argus-lib/captcha-cli keygen
```

This prints a `masterKey` and a demo site `secret`. Store both in your secret manager.

## 2. Run the Argus service

The fastest path is the demo stack:

```bash
pnpm install
make demo          # docker compose: argus + redis + demo site
# open http://localhost:5174
```

Or run the service directly:

```bash
export ARGUS_MASTER_KEY="<base64url 32B>"
export ARGUS_SITEKEY="ark_live_acme"
export ARGUS_SITE_SECRET="ars_live_<...>"
export ARGUS_KID="k_2026_01"
export ARGUS_ALLOWED_ORIGINS="https://acme.example.com"
export ARGUS_PUBLIC_URL="https://captcha.example.com"
node server/dist/main.js        # listens on :8080
```

## 3. Embed the widget (web)

```html
<script type="module">
  import { ArgusCaptcha } from "https://captcha.example.com/v1/widget/index.js";
  const cap = new ArgusCaptcha({
    sitekey: "ark_live_acme",
    endpoint: "https://captcha.example.com",
    onSuccess: (r) => { document.querySelector("#captcha-token").value = r.token; },
  });
  cap.mount(document.querySelector("#captcha"));
  cap.execute();           // shows the "I'm human" checkbox
</script>
```

The user clicks **I'm human**. An invisible behavioral check runs; if it's not confident it escalates to PoW/slider/image in place. On success you receive a `token`.

## 4. Verify the token on your backend

Verification is **offline** — your backend never calls the Argus service.

```js
// Node (backend-sdk/captcha-nodejs or @argus-lib/captcha-server both export verifyToken)
import { verifyToken } from "argus-captcha";
const r = verifyToken(body.token, process.env.ARGUS_SITE_SECRET, { sitekey: "ark_live_acme" });
if (!r.valid) throw new Error(r.code);
if (r.claims.rs > 80) throw new Error("risk too high");
```

See [`backend-*.md`] for PHP / Go / Rust / C++ / Python / Ruby / Zig / Java.

## Next

- [self-hosting.md](self-hosting.md) — deploy, Redis, tuning
- [key-management.md](key-management.md) — rotation, secret managers
- [integration-web.md](integration-web.md) / [integration-android.md](integration-android.md) / [integration-ios.md](integration-ios.md)
- [threat-model.md](threat-model.md) — what it defends, and what it doesn't
