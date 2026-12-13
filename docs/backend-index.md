# Backend verifiers

Every backend does the **same offline check** against `spec/vectors/token-v1.json`
and returns `{ valid, code, claims }`. Pick yours:

| Language | Package / path | Status |
|---|---|---|
| Node | `backends/node` (npm `argus-captcha`) | ✅ tested |
| Python | `backends/python` (zero deps) | ✅ tested |
| Ruby | `backends/ruby` (zero deps) | ✅ tested |
| PHP | `backends/php` (zero deps) | ✅ tested |
| Go | `backends/go` (stdlib only) | ✅ tested |
| Rust | `backends/rust` (hmac/sha2/serde) | ✅ tested |
| C++ | `backends/cpp` (OpenSSL + nlohmann/json) | ✅ tested |
| Java | `backends/java` (JDK17 + Jackson) | skeleton (needs JDK17) |
| Zig | `backends/zig` (std only) | skeleton (needs zig) |

Run them all:

```bash
make conformance
```

The result is byte-identical across languages: a token signed by the Argus
service verifies in every one.
