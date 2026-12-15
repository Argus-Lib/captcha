# argus-captcha (Python)

Offline verifier for Argus CAPTCHA tokens. Zero dependencies.

```python
from argus_captcha import verify_token, VerifyOptions
r = verify_token(token, "ars_live_...", VerifyOptions(sitekey="ark_live_..."))
assert r.valid
```

See `spec/token.md`.
