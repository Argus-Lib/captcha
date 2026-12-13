# rust backend

Install: cargo add argus-captcha

```
let c = argus_captcha::verify(&token, &secret, &argus_captcha::VerifyOptions { sitekey: Some("ark_live_acme".into()), ..Default::default() })?;
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
