# go backend

Install: go get github.com/argus-captcha/argus/backend-sdk/captcha-go

```
c, err := argus.Verify(token, secret, argus.VerifyOptions{Sitekey: "ark_live_acme"})
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
