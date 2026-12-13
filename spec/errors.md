# Argus error codes (v1)

## Service errors (`error.code` in `/v1/*` responses)

| Code | HTTP | Retryable | Meaning / handling |
|---|---|---|---|
| `ARGUS_INVALID_REQUEST` | 400 | no | Missing/typed-wrong field (schema rejection) |
| `ARGUS_UNKNOWN_SITEKEY` | 400 | no | `sitekey` not configured on the service |
| `ARGUS_SITE_DISABLED` | 403 | no | Site disabled |
| `ARGUS_ORIGIN_NOT_ALLOWED` | 403 | no | Origin/Referer not in `allowedOrigins` |
| `ARGUS_CHALLENGE_TYPE_NOT_ALLOWED` | 400 | no | Site has not enabled this challenge type |
| `ARGUS_CHALLENGE_INVALID` | 400 | no | Ticket corrupt / AAD mismatch / decrypt failed |
| `ARGUS_CHALLENGE_EXPIRED` | 410 | yes | Ticket expired → re-init |
| `ARGUS_ANSWER_FORMAT` | 400 | no | `answer` structure wrong for the challenge type |
| `ARGUS_ANSWER_INCORRECT` | 200 | yes | Wrong answer; `attemptsLeft` shrinks |
| `ARGUS_RISK_TOO_HIGH` | 200 | yes | Trail/behavior score insufficient; may carry `next` |
| `ARGUS_TOO_MANY_FAILURES` | 200 | yes | Per-ticket or per-IP failure cap hit; temporary block |
| `ARGUS_RATE_LIMITED` | 429 | yes | Rate limited; `Retry-After` header |
| `ARGUS_ASSET_INVALID` | 404 | no | Asset token invalid/expired |
| `ARGUS_CENTRAL_REQUIRED` | 409 | no | An operation (e.g. one-time verify) needs central mode |
| `ARGUS_INTERNAL` | 500 | yes | Internal error (never leaks details) |

## Token-verification codes (`VerifyResult.code`, no HTTP)

Emitted by offline SDKs and by `/v1/siteverify` (`codes[]`).

| Code | Meaning |
|---|---|
| `TOKEN_MALFORMED` | Not 3 parts, bad prefix, undecodable JSON, or bad claim types |
| `TOKEN_BAD_SIGNATURE` | HMAC mismatch (constant-time compared) |
| `TOKEN_UNKNOWN_KID` | `kid` not present in the supplied `keys` map |
| `TOKEN_EXPIRED` | `now > exp + skew` |
| `TOKEN_NOT_YET_VALID` | `now + skew < iat` |
| `TOKEN_WRONG_SITEKEY` | `sk` differs from expected sitekey |
| `TOKEN_CDATA_MISMATCH` | `cd` does not equal `b64url(sha256(cdata))` |
| `TOKEN_CLIENT_MISMATCH` | `cb` does not match the client binding |
| `TOKEN_REPLAYED` | `jti` already consumed (replay store enabled) |
| `TOKEN_REPLAY_STORE_ERROR` | Replay store unreachable — decide per policy (fail closed recommended) |
