// Argus CAPTCHA offline token verifier (C++). Mirrors spec/token.md.
#pragma once
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace argus {

struct Claims {
    int v = 0;
    std::string iss, kid, sk, ch, mode, jti;
    long long iat = 0, exp = 0;
    int rs = 0;
    std::optional<std::string> cd, cb;
};

struct VerifyOptions {
    std::optional<long long> now;
    long long skew_sec = 60;
    std::optional<std::string> sitekey;
    std::optional<std::string> cdata;
    std::optional<std::string> client_id;
    std::optional<std::string> client_bind_key;
    std::unordered_map<std::string, std::string> keys;
};

struct VerifyResult {
    bool valid = false;
    std::string code;
    Claims claims;
};

/// Verify an Argus token offline with the site secret.
VerifyResult verify(const std::string& token, const std::string& secret,
                    const VerifyOptions& opts = {});

}  // namespace argus
