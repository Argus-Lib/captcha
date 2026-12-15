#include "argus/argus.hpp"
#include "nlohmann/json.hpp"

#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/crypto.h>
#include <openssl/sha.h>

#include <chrono>
#include <sstream>

namespace argus {

namespace {

std::string b64url_decode_bytes_to_string(const std::string& in) {
    std::string s = in;
    for (char& c : s) {
        if (c == '-') c = '+';
        else if (c == '_') c = '/';
    }
    while (s.size() % 4) s += '=';
    std::string out;
    out.resize(s.size());  // upper bound
    int len = EVP_DecodeBlock(reinterpret_cast<unsigned char*>(out.data()),
                              reinterpret_cast<const unsigned char*>(s.data()),
                              static_cast<int>(s.size()));
    if (len < 0) return {};
    size_t pad = 0;
    for (auto it = s.rbegin(); it != s.rend() && *it == '='; ++it) pad++;
    out.resize(static_cast<size_t>(len) - pad);
    return out;
}

std::vector<unsigned char> b64url_decode(const std::string& in) {
    std::string s = b64url_decode_bytes_to_string(in);
    return std::vector<unsigned char>(s.begin(), s.end());
}

std::string b64url_encode(const unsigned char* data, size_t len) {
    std::string out;
    out.resize(4 * ((len + 2) / 3) + 1);
    int n = EVP_EncodeBlock(reinterpret_cast<unsigned char*>(out.data()), data, static_cast<int>(len));
    out.resize(n);
    for (char& c : out) {
        if (c == '+') c = '-';
        else if (c == '/') c = '_';
    }
    while (!out.empty() && out.back() == '=') out.pop_back();
    return out;
}

std::vector<unsigned char> hmac_sha256(const std::string& key, const std::string& data) {
    unsigned char out[EVP_MAX_MD_SIZE];
    unsigned int len = 0;
    HMAC(EVP_sha256(), key.data(), static_cast<int>(key.size()),
         reinterpret_cast<const unsigned char*>(data.data()), data.size(), out, &len);
    return std::vector<unsigned char>(out, out + len);
}

std::vector<std::string> split(const std::string& s, char delim) {
    std::vector<std::string> parts;
    std::stringstream ss(s);
    std::string item;
    while (std::getline(ss, item, delim)) parts.push_back(item);
    return parts;
}

}  // namespace

VerifyResult verify(const std::string& token, const std::string& secret,
                    const VerifyOptions& opts) {
    VerifyResult r;
    auto parts = split(token, '.');
    if (parts.size() != 4 || parts[0] != "argus" || parts[1] != "v1") {
        r.code = "TOKEN_MALFORMED";
        return r;
    }
    const std::string& payload_b64 = parts[2];
    const std::string& sig_b64 = parts[3];

    std::string chosen = secret;
    if (!opts.keys.empty()) {
        auto raw = b64url_decode_bytes_to_string(payload_b64);
        if (raw.empty()) { r.code = "TOKEN_MALFORMED"; return r; }
        auto j = nlohmann::json::parse(raw, nullptr, false);
        if (j.is_discarded() || !j.contains("kid") || !j["kid"].is_string()) {
            r.code = "TOKEN_MALFORMED";
            return r;
        }
        auto kid = j["kid"].get<std::string>();
        auto it = opts.keys.find(kid);
        if (it == opts.keys.end()) { r.code = "TOKEN_UNKNOWN_KID"; return r; }
        chosen = it->second;
    }
    if (chosen.empty()) { r.code = "TOKEN_MALFORMED"; return r; }

    auto expected = hmac_sha256(chosen, "argus.v1." + payload_b64);
    auto sig = b64url_decode(sig_b64);
    if (sig.size() != expected.size() || CRYPTO_memcmp(sig.data(), expected.data(), sig.size()) != 0) {
        r.code = "TOKEN_BAD_SIGNATURE";
        return r;
    }

    auto raw = b64url_decode_bytes_to_string(payload_b64);
    auto j = nlohmann::json::parse(raw, nullptr, false);
    if (j.is_discarded() || !j.contains("v") || !j.contains("iss") || !j.contains("sk") ||
        !j.contains("iat") || !j.contains("exp") || !j.contains("rs") ||
        j["v"] != 1 || j["iss"] != "argus" || !j["sk"].is_string() ||
        !j["iat"].is_number_integer() || !j["exp"].is_number_integer() || !j["rs"].is_number_integer()) {
        r.code = "TOKEN_MALFORMED";
        return r;
    }

    long long now = opts.now.value_or(
        std::chrono::duration_cast<std::chrono::seconds>(
            std::chrono::system_clock::now().time_since_epoch()).count());
    long long exp = j["exp"].get<long long>();
    long long iat = j["iat"].get<long long>();
    if (now > exp + opts.skew_sec) { r.code = "TOKEN_EXPIRED"; return r; }
    if (now + opts.skew_sec < iat) { r.code = "TOKEN_NOT_YET_VALID"; return r; }

    std::string sk = j["sk"].get<std::string>();
    if (opts.sitekey && sk != *opts.sitekey) { r.code = "TOKEN_WRONG_SITEKEY"; return r; }

    // cdata binding: cd must equal b64url(sha256(cdata))
    if (opts.cdata) {
        unsigned char digest[SHA256_DIGEST_LENGTH];
        SHA256(reinterpret_cast<const unsigned char*>(opts.cdata->data()), opts.cdata->size(), digest);
        std::string want = b64url_encode(digest, SHA256_DIGEST_LENGTH);
        std::string cd = (j.contains("cd") && j["cd"].is_string()) ? j["cd"].get<std::string>() : "";
        if (cd != want) { r.code = "TOKEN_CDATA_MISMATCH"; return r; }
    }

    // client binding
    if (opts.client_id && opts.client_bind_key) {
        auto mac = hmac_sha256(*opts.client_bind_key, *opts.client_id);
        std::string full = b64url_encode(mac.data(), mac.size());
        std::string want = full.substr(0, 16);
        std::string cb = (j.contains("cb") && j["cb"].is_string()) ? j["cb"].get<std::string>() : "";
        if (cb != want) { r.code = "TOKEN_CLIENT_MISMATCH"; return r; }
    }

    Claims c;
    c.v = 1;
    c.iss = "argus";
    c.kid = j.value("kid", "");
    c.sk = sk;
    c.ch = j.value("ch", "");
    c.mode = j.value("mode", "");
    c.jti = j.value("jti", "");
    c.iat = iat;
    c.exp = exp;
    c.rs = j["rs"].get<int>();
    if (j.contains("cd") && j["cd"].is_string()) c.cd = j["cd"].get<std::string>();
    if (j.contains("cb") && j["cb"].is_string()) c.cb = j["cb"].get<std::string>();

    r.valid = true;
    r.claims = c;
    return r;
}

}  // namespace argus
