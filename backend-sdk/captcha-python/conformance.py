"""Run the shared Argus token vectors against the Python verifier."""
import json
import sys

from argus_captcha import verify_token, VerifyOptions

path = sys.argv[1]
v = json.load(open(path))
fails = 0


def ok(name, cond, detail=""):
    global fails
    if cond:
        print(f"  PASS {name}")
    else:
        print(f"  FAIL {name} {detail}")
        fails += 1


for tc in v["valid"]:
    o = dict(tc.get("opts", {}))
    opts = VerifyOptions(now=v["now"], **o)
    r = verify_token(tc["token"], v["secret"], opts)
    claims_ok = r.valid and all(r.claims.get(k) == val for k, val in tc["claims"].items())
    ok(f"valid:{tc['name']}", claims_ok, r.code if not r.valid else "")

for tc in v["invalid"]:
    o = dict(tc.get("opts", {}))
    opts = VerifyOptions(now=v["now"], **o)
    r = verify_token(tc["token"], v["secret"], opts)
    ok(f"invalid:{tc['name']} ({tc['code']})", (not r.valid) and r.code == tc["code"], r.code)

print("PYTHON: all vectors passed" if fails == 0 else f"PYTHON: {fails} failures")
sys.exit(0 if fails == 0 else 1)

# --- guard smoke (header middleware core) ---
try:
    from argus_guard import Guard, GuardError, match_route
    assert match_route("POST /api/*", "POST", "/api/submit") is True
    assert match_route("POST /api/*", "GET", "/api/submit") is False
    g = Guard(sitekey="k", secret="s", routes=["POST /api/*"], skip=["/health*"])
    assert g.applies("POST", "/api/submit") and not g.applies("GET", "/healthz")
    try:
        g.check("POST", "/api/submit", None)
        raise SystemExit("expected GuardError")
    except GuardError as e:
        assert e.code == "TOKEN_MISSING"
    print("PYTHON: guard smoke passed")
except ImportError:
    pass
