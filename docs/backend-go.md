# go backend

Install: go get github.com/argus-captcha/argus/backends/go

```
c, err := argus.Verify(token, secret, argus.VerifyOptions{Sitekey: "ark_live_acme"})
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
