# Zero-intrusion guard with Flask. The token comes from X-Argus-Token.
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../python"))
from flask import Flask, request, jsonify
from argus_guard import Guard, GuardError

app = Flask(__name__)
guard = Guard(sitekey="ark_live_acme", secret=os.getenv("ARGUS_SITE_SECRET"),
              routes=["POST /api/submit"], skip=["/health*"], max_risk=80)

@app.before_request
def captcha_guard():
    try:
        request.argus_claims = guard.check(request.method, request.path, request.headers.get(guard.header))
    except GuardError as e:
        return jsonify(ok=False, error="captcha_required", code=e.code), 403

@app.post("/api/submit")
def submit():
    return jsonify(ok=True, risk=getattr(request, "argus_claims", {}).get("risk"))

@app.get("/healthz")
def health():
    return "ok"
