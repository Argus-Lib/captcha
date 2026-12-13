# Backend integration — middleware + header token (zero intrusion)

The recommended way to protect routes: install **one middleware** and the token
is read from a header and verified for you. Your handlers contain **zero captcha
code** — they only run if the token was valid.

```
Browser: fetch("/api/submit", { headers: { "X-Argus-Token": cap.getToken() } })
Server:  [middleware] reads X-Argus-Token → verify → 403 or next()
Handler: [your code] — no captcha logic
```

Two token models (configure on the service per site via `tokenMode`):

| `tokenMode` | Token looks like | How the middleware verifies | Needs network? |
|---|---|---|---|
| `signed` (default) | `argus.v1.…` | Offline HMAC with your `site_secret` | ❌ no |
| `opaque` | `opt_…` | Calls `POST /v1/siteverify` (one-time, consumed) | ✅ yes |

You can mix: `argusGuard` auto-routes an `opt_…` token to online verification
even if you configured `signed`.

## Node — `@argus-lib/captcha-verify`

```ts
import Fastify from "fastify";
import { argusFastifyGuard } from "@argus-lib/captcha-verify";

const app = Fastify();

// One registration. Only the listed routes are guarded — nothing else changes.
await app.register(argusFastifyGuard, {
  sitekey: "ark_live_acme",
  secret: process.env.ARGUS_SITE_SECRET,   // required for signed mode
  mode: process.env.ARGUS_TOKEN_MODE === "opaque" ? "opaque" : "signed",
  verifyUrl: "https://captcha.example.com", // required for opaque mode
  header: "x-argus-token",                  // default
  routes: ["POST /api/submit", "PUT /api/*"], // only these are checked
  skip: ["/health*"],                        // always allowed
  maxRisk: 80,                               // reject high-risk tokens
});

app.post("/api/submit", async (req, reply) => {
  // No captcha code. Runs only if the middleware verified the token.
  const claims = (req as any).argus?.claims; // { challenge, risk, ... }
  return { ok: true, risk: claims?.risk };
});
```

Express / Connect / raw http:

```ts
import { argusGuard } from "@argus-lib/captcha-verify";
const guard = argusGuard({ sitekey, secret, routes: ["POST /api/*"] });
app.use(guard.middleware);          // Express: app.use(guard.middleware)
```

Manual (no middleware): `guard.verify(token)` returns the claims or throws.

## Java — Spring (filter / interceptor)

```java
// ArgusFilter reads X-Argus-Token, verifies (offline or via siteverify),
// and only lets the request through on success. Register for chosen paths only.
registry.addInterceptor(new ArgusInterceptor(sitekey, siteSecret, verifyUrl, mode))
        .addPathPatterns("/api/**")
        .excludePathPatterns("/health/**");
```

The interceptor exposes claims to controllers via a request attribute; the
controller body has no captcha code. (See `backends/java` for `ArgusVerifier`
which the interceptor calls for signed tokens; for opaque it POSTs to
`/v1/siteverify`.)

## Go — net/http middleware

```go
guard := argus.HeaderGuard(argus.GuardConfig{
    Sitekey: "ark_live_acme",
    Secret:  os.Getenv("ARGUS_SITE_SECRET"),
    Header:  "X-Argus-Token",
    Routes:  []string{"POST /api/submit"},
})
mux.Handle("/api/submit", guard(http.HandlerFunc(submit)))
// submit runs only after the token is verified; claims are in the request context.
```

## PHP / Python / Ruby / Rust / C++

Same shape — a request filter/middleware that:
1. matches the configured route patterns,
2. reads the token header (`X-Argus-Token` by default),
3. verifies (offline HMAC for `signed`, or a POST to `/v1/siteverify` for `opaque`),
4. returns 403 on failure, otherwise lets the request proceed and exposes the claims.

The frontend puts the token in the header via the SDK:

```js
await fetch("/api/submit", { method: "POST", headers: cap.authHeaders() });
// authHeaders() -> { "X-Argus-Token": "<token>" }
```

## Config summary

| Option | Meaning |
|---|---|
| `sitekey` | public site key (required) |
| `secret` | site secret (required for signed) |
| `mode` | `signed` (offline) or `opaque` (online one-time) |
| `verifyUrl` | Argus service URL (required for opaque) |
| `header` | token header name (default `x-argus-token`) |
| `routes` | route patterns to guard; omit = guard all |
| `skip` | route patterns to always allow |
| `maxRisk` | reject tokens above this risk (0–100) |
| `maxAgeSec` | reject tokens older than this |

Pattern syntax: `"METHOD /path"`, `"POST /api/*"`, `"*"` (any). Default method `*`.

## Why this design

- **Zero intrusion**: handlers have no captcha code; the guard is one registration.
- **Route-scoped**: only the routes you list are protected — login, signup, submit, etc.
- **Header-based**: works uniformly for JSON, form, file-upload, GraphQL endpoints — the token isn't entangled with your request body schema.
- **Both models**: offline (no network, fastest) or online one-time (strongest anti-replay), your choice per site.
