# Key management

Argus has three kinds of key material. Only **two** are secret.

| Key | Format | Who holds it | Secret? |
|---|---|---|---|
| `masterKey` | 32 bytes, base64url | Argus service only | **yes — never leaves the process** |
| Site `secret` | `ars_live_*` / `ars_test_*`, 32 bytes | Argus service **and** the site backend | **yes** |
| `sitekey` | `ark_live_*` / `ark_test_*` | public (shipped to browsers) | no |
| `kid` | short string, e.g. `k_2026_01` | public (inside token) | no |

## Generating

```bash
npx @argus-lib/captcha-cli keygen        # masterKey + one site
npx @argus-lib/captcha-cli secret        # a single random secret
```

## Storing

- Put `masterKey` and every site `secret` in a **secret manager** (Vault, AWS/GCP Secrets Manager, k8s Secret).
- Inject via environment or a mounted file, not in `argus.config.json` values. The config loader expands `${ENV}`:

```json
{ "masterKey": "${ARGUS_MASTER_KEY}",
  "sites": { "ark_live_acme": { "kid": "k_2026_01", "secret": "${ACME_SITE_SECRET}", ... } } }
```

- CI runs `gitleaks` to block accidental commits.
- The service **redacts** `masterKey`/`secret` from logs; never log request bodies that may contain them.

## Derivation (why one master key is enough)

The master key is never used directly as a cipher key. Argus derives sub-keys via HKDF-SHA256 with **domain-separated labels**:

- `argus/ticket/v1` → challenge-ticket encryption
- `argus/asset/v1` → asset-token encryption
- `argus/client-bind/v1` → client-binding HMAC

So compromising one label's sub-key does not weaken the others, and rotating the master key rotates all of them.

## Rotation

### Rotating a site secret (routine)

1. Add the **new** `kid` + secret to the site config on the Argus service, and to the site backend's key map (`keys: { oldKid: oldSecret, newKid: newSecret }`).
2. Configure issuance to use the new `kid`.
3. Wait longer than the **max token TTL** (≤ 900 s) so no token signed with the old kid is still live.
4. Remove the old kid.

Site backends accept a `keys` map so verification works during the overlap.

### Rotating the master key (suspected compromise)

1. Generate a new master key.
2. Deploy it. In-flight tickets encrypted under the old key become invalid (tickets are short-lived, ≤ 300 s, so this is a brief blip; users just re-init).
3. Treat the old master key as compromised → **rotate all site secrets too** (an attacker with the old master key could have decrypted tickets, but could not forge tokens — those need a site secret).
4. Audit logs for unusual `siteverify`/`answer` activity.

Remember: an attacker who obtains only `masterKey` can **read** answers but **cannot forge tokens** (that requires the site secret, which they don't have). An attacker who obtains a site `secret` can forge tokens for that site — so a leaked site secret is the more dangerous of the two for a given site.
