# php backend

Install: composer require argus-captcha/php

```
$r = ArgusCaptcha\Argus::verify($token, $secret, new ArgusCaptcha\VerifyOptions(sitekey: "ark_live_acme"));
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
