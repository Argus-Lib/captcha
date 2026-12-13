# Argus CAPTCHA — Quickstart (5 minutes)

Argus has **three pieces**. You deploy one, embed one, and `import` one:

| Piece | What | You do |
|---|---|---|
| ① **Verification service** | Issues challenges, judges them server-side, signs tokens, hosts the widget. | Deploy once (Docker). |
| ② **Frontend SDK** | The widget (iframe popup: "I'm human" → slider/image/PoW). | Add a `<div>` + 3 lines. |
| ③ **Offline verify SDK** | `verifyToken(token, secret)` in your backend language. | One call. **No network to ①.** |

Your backend and the service share **one `site_secret`** (config, not a runtime call).
Verifying a token is **offline** — your backend never talks to the service.

```
Browser (your page + widget iframe)          Verification service (①)
        │  init / answer  ─────────────────▶  issues challenge, judges, signs
        │  ◀───────────────  token
        │  submit form {token}
        ▼
Your backend (③)  verifyToken(token, site_secret)  — offline, no call to ①
```

---

## 1. Start the service

```bash
# generate your own keys once:
npx @argus-lib/captcha-cli keygen     # or: openssl rand -base64 32

docker compose up --build             # or: pnpm install && pnpm -r build && PORT=8080 node node/server/dist/main.js
open http://localhost:8080            # built-in demo: verify + submit
```

The service serves everything on **one port**: the widget (`/v1/widget/*`), the API
(`/v1/challenge/*`), images (`/v1/asset/*`), and a demo page at `/`.

## 2. Embed on your page (any frontend)

```html
<div id="captcha"></div>
<script type="module">
  const { ArgusCaptcha } = await import("http://your-host:8080/v1/widget/index.js");
  const cap = new ArgusCaptcha({
    sitekey: "ark_live_demo",
    endpoint: "http://your-host:8080",          // the verification service
    onSuccess: (r) => { document.querySelector("#tok").value = r.token; },
  });
  cap.mount(document.getElementById("captcha"));
  await cap.execute();                           // shows "I'm human" → challenge
</script>
<input type="hidden" id="tok" name="argus-token" />
```

The ticket rotates automatically in an HTTP header — **you never handle it**.

## 3. Verify the token in YOUR backend (offline)

Pick your language — all are in `backends/` and pass the same `spec/vectors`:

**Node**
```js
import { verifyToken } from "argus-captcha"; // backends/node
const r = verifyToken(req.body["argus-token"], process.env.ARGUS_SITE_SECRET,
                      { sitekey: "ark_live_demo" });
if (!r.valid) return reject(r.code);
if (r.claims.rs > 80) return reject("risk too high");
```

**Java** (one call, offline)
```java
VerifyResult r = ArgusVerifier.verify(
    req.getParameter("argus-token"),
    System.getenv("ARGUS_SITE_SECRET"),
    new VerifyOptions(null, 60L, "ark_live_demo", null, null, null, null));
if (!r.valid()) throw new SecurityException(r.code());
```

**Go**
```go
claims, err := argus.Verify(token, os.Getenv("ARGUS_SITE_SECRET"),
    argus.VerifyOptions{Sitekey: "ark_live_demo"})
if err != nil { http.Error(w, err.Error(), http.StatusForbidden); return }
```

**PHP · Python · Ruby · Rust · C++ · Zig** — see `backends/<lang>/` and `docs/backend-*.md`.

> A **Java monolith** needs only two things: (a) point your page's SDK at a deployed
> Argus service, (b) call `ArgusVerifier.verify(...)` in your controller. The big
> Java service does not run or call Argus at runtime — verification is a local HMAC
> check against the shared secret.

## 4. Generate keys & configure

```bash
npx @argus-lib/captcha-cli keygen      # masterKey + a site key/secret
```

Put them in the service env (`ARGUS_MASTER_KEY`, `ARGUS_SITEKEY`, `ARGUS_SITE_SECRET`)
and give the **site secret** to your backend (it needs it to verify tokens; it does
**not** need the master key). Configure per site via `ARGUS_CONFIG` JSON or env —
allowed origins, enabled challenges, difficulty. See [self-hosting.md](docs/self-hosting.md).

## What NOT to do

- Don't put the `masterKey` in your frontend — the frontend has **zero** keys (only the public `sitekey`).
- Don't call the verification service from your backend to "check" a token — verify offline with the secret.
- Don't treat the CAPTCHA as your only defense — combine with rate limiting and input validation (see the [Argus family](../README.md)).
