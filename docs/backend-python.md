# python backend

Install: pip install argus-captcha (or copy argus_captcha.py)

```
from argus_captcha import verify_token, VerifyOptions
r = verify_token(token, secret, VerifyOptions(sitekey="ark_live_acme"))
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
