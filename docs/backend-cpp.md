# cpp backend

Install: add_subdirectory(backend-sdk/captcha-cpp) # links OpenSSL

```
auto r = argus::verify(token, secret, argus::VerifyOptions{ .sitekey = "ark_live_acme" });
if (!r.valid) throw std::runtime_error(r.code);
```

All semantics match [spec/token.md](../spec/token.md). Run `make conformance`.
