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
controller body has no captcha code. (See `backend-sdk/captcha-java` for `ArgusVerifier`
which the interceptor calls for signed tokens; for opaque it POSTs to
`/v1/siteverify`.)

## Go — net/http middleware

```go
guard := argus.NewGuard(argus.GuardConfig{
    Sitekey: "ark_live_acme",
    Secret:  os.Getenv("ARGUS_SITE_SECRET"), // or VerifyURL: "..." for opaque
    Routes:  []string{"POST /api/submit"},
    Skip:    []string{"/health*"},
    MaxRisk: 80,
})
mux.Handle("/api/submit", guard.Handler(http.HandlerFunc(submit)))
// submit runs only after the token is verified; claims in r.Context().Value(argus.ClaimsContextKey).
```

## PHP — `ArgusCaptcha\Guard`

```php
$guard = new ArgusCaptcha\Guard([
    'sitekey' => 'ark_live_acme', 'secret' => getenv('ARGUS_SITE_SECRET'),
    'routes' => ['POST /api/submit'], 'skip' => ['/health*'], 'maxRisk' => 80,
]);
$claims = $guard->check($_SERVER['REQUEST_METHOD'], $path, $guard->tokenFromHeaders(getallheaders()));
// or catch ArgusCaptcha\GuardException and return 403.
```

## Python — `argus_guard.Guard` (+ WSGI middleware)

```python
from argus_guard import Guard, GuardError, GuardMiddleware
guard = Guard(sitekey="ark_live_acme", secret=SECRET,
              routes=["POST /api/submit"], skip=["/health*"], max_risk=80)
claims = guard.check(request.method, request.path, request.headers.get(guard.header))
# WSGI: app = GuardMiddleware(app, guard)  → 403 on failure, claims in environ["argus.claims"]
```

## Ruby — `ArgusCaptcha::Guard` (+ Rack middleware)

```ruby
guard = ArgusCaptcha::Guard.new(sitekey: "ark_live_acme", secret: SECRET,
                                routes: ["POST /api/submit"], skip: ["/health*"])
claims = guard.check("POST", "/api/submit", env["HTTP_X_ARGUS_TOKEN"])
# Rack: use ArgusCaptcha::GuardMiddleware, guard
```

## Java — `ArgusGuard` + `ArgusSpringInterceptor`

```java
ArgusGuard guard = ArgusGuard.builder()
    .sitekey("ark_live_acme").secret(System.getenv("ARGUS_SITE_SECRET"))
    .routes(List.of("POST /api/submit")).maxRisk(80).build();
// Spring MVC: registry.addInterceptor(new ArgusSpringInterceptor(guard)).addPathPatterns("/api/**");
// claims: (ArgusGuard.GuardClaims) request.getAttribute(ArgusSpringInterceptor.CLAIMS_ATTR)
```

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
