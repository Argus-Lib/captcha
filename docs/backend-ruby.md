# ruby backend

Install: gem 'argus_captcha' (or require lib/argus_captcha)

```
require "argus_captcha"
r = ArgusCaptcha.verify_token(token, secret, ArgusCaptcha::VerifyOptions.new(sitekey: "ark_live_acme"))
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
