# Backend verifiers

Every backend does the **same offline check** against `spec/vectors/token-v1.json`
and returns `{ valid, code, claims }`. Pick yours:

| Language | Package / path | Status |
|---|---|---|
| Node | `backend-sdk/captcha-nodejs` (npm `argus-captcha`) | ✅ tested |
| Python | `backend-sdk/captcha-python` (zero deps) | ✅ tested |
| Ruby | `backend-sdk/captcha-ruby` (zero deps) | ✅ tested |
| PHP | `backend-sdk/captcha-php` (zero deps) | ✅ tested |
| Go | `backend-sdk/captcha-go` (stdlib only) | ✅ tested |
| Rust | `backend-sdk/captcha-rust` (hmac/sha2/serde) | ✅ tested |
| C++ | `backend-sdk/captcha-cpp` (OpenSSL + nlohmann/json) | ✅ tested |
| Java | `backend-sdk/captcha-java` (JDK17 + Jackson) | skeleton (needs JDK17) |
| Zig | `backend-sdk/captcha-zig` (std only) | skeleton (needs zig) |

Run them all:

```bash
make conformance
```

The result is byte-identical across languages: a token signed by the Argus
service verifies in every one.
