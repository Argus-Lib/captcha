#include "argus/argus.hpp"
#include "nlohmann/json.hpp"
#include <fstream>
#include <iostream>

int main(int argc, char** argv) {
    if (argc < 2) { std::cerr << "usage: vectors_test <token-v1.json>\n"; return 2; }
    std::ifstream f(argv[1]);
    auto v = nlohmann::json::parse(f);
    const std::string secret = v["secret"];
    const long long now = v["now"];
    int fails = 0;
    auto check = [&](const std::string& name, bool cond, const std::string& detail) {
        if (cond) std::cout << "  PASS " << name << "\n";
        else { std::cout << "  FAIL " << name << " " << detail << "\n"; fails++; }
    };

    for (auto& tc : v["valid"]) {
        argus::VerifyOptions opts;
        opts.now = now;
        if (tc.contains("opts")) {
            auto& o = tc["opts"];
            if (o.contains("sitekey")) opts.sitekey = o["sitekey"].get<std::string>();
            if (o.contains("cdata")) opts.cdata = o["cdata"].get<std::string>();
            if (o.contains("keys")) for (auto& [k, val] : o["keys"].items()) opts.keys[k] = val.get<std::string>();
        }
        auto r = argus::verify(tc["token"].get<std::string>(), secret, opts);
        bool ok = r.valid;
        if (ok && tc.contains("claims")) for (auto& [k, val] : tc["claims"].items()) {
            if (k == "ch") ok = ok && r.claims.ch == val.get<std::string>();
            if (k == "sk") ok = ok && r.claims.sk == val.get<std::string>();
        }
        check("valid:" + tc["name"].get<std::string>(), ok, r.code);
    }
    for (auto& tc : v["invalid"]) {
        argus::VerifyOptions opts;
        opts.now = now;
        if (tc.contains("opts")) {
            auto& o = tc["opts"];
            if (o.contains("sitekey")) opts.sitekey = o["sitekey"].get<std::string>();
            if (o.contains("cdata")) opts.cdata = o["cdata"].get<std::string>();
            if (o.contains("keys")) for (auto& [k, val] : o["keys"].items()) opts.keys[k] = val.get<std::string>();
        }
        auto r = argus::verify(tc["token"].get<std::string>(), secret, opts);
        std::string want = tc["code"];
        check("invalid:" + tc["name"].get<std::string>() + " (" + want + ")",
              !r.valid && r.code == want, r.code);
    }
    std::cout << (fails == 0 ? "CPP: all vectors passed\n" : "CPP: failures\n");
    return fails == 0 ? 0 : 1;
}
