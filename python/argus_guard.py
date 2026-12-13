"""Argus header-token guard (middleware) for business backends.

Zero-intrusion: the token is read from a header and verified only on configured
routes; handlers carry no captcha code. Signed tokens verify offline; opaque
("opt_...") tokens verify via POST {verify_url}/v1/siteverify (single-use).

Framework-agnostic core:

    from argus_guard import Guard
    g = Guard(sitekey="ark_live_acme", secret=SECRET,
              routes=["POST /api/submit"], skip=["/health*"], max_risk=80)
    claims = g.check("POST", "/api/submit", token_from_header)  # raises GuardError

WSGI middleware:

    app = GuardMiddleware(app, g)

Django / Flask: call g.check(...) in a decorator or before_request.
"""
from __future__ import annotations

import json
import re
import urllib.request
from typing import Any


class GuardError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def match_route(pattern: str, method: str, path: str) -> bool:
    parts = pattern.split()
    m, p = "*", pattern.strip()
    if len(parts) == 2:
        m, p = parts[0].upper(), parts[1]
    if m != "*" and m != method.upper():
        return False
    if p in ("*", "/*"):
        return True
    re_pattern = "^" + re.escape(p).replace("\\*", ".*") + ("" if p.endswith("*") else "$")
    return re.match(re_pattern, path) is not None


class Guard:
    DEFAULT_HEADER = "X-Argus-Token"

    def __init__(
        self,
        sitekey: str,
        secret: str | None = None,
        verify_url: str | None = None,
        header: str | None = None,
        routes: list[str] | None = None,
        skip: list[str] | None = None,
        max_risk: int = 0,
    ):
        self.sitekey = sitekey
        self.secret = secret
        self.verify_url = verify_url
        self.header = header or self.DEFAULT_HEADER
        self.routes = routes or []
        self.skip = skip or []
        self.max_risk = max_risk

    def applies(self, method: str, path: str) -> bool:
        for s in self.skip:
            if match_route(s, method, path):
                return False
        if not self.routes:
            return True
        return any(match_route(r, method, path) for r in self.routes)

    def check(self, method: str, path: str, token: str | None) -> dict[str, Any]:
        if not self.applies(method, path):
            return {}
        if not token:
            raise GuardError("TOKEN_MISSING")
        return self.verify(token)

    def verify(self, token: str) -> dict[str, Any]:
        if token.startswith("opt_") or (self.verify_url and not self.secret):
            return self._verify_opaque(token)
        from argus_captcha import verify_token, VerifyOptions

        r = verify_token(token, self.secret or "", VerifyOptions(sitekey=self.sitekey))
        if not r.valid:
            raise GuardError(r.code or "TOKEN_INVALID")
        c = r.claims or {}
        risk = int(c.get("rs", 0))
        if self.max_risk > 0 and risk > self.max_risk:
            raise GuardError("RISK_TOO_HIGH")
        return {
            "challenge": c.get("ch"),
            "risk": risk,
            "issuedAt": c.get("iat"),
            "expiresAt": c.get("exp"),
        }

    def _verify_opaque(self, token: str) -> dict[str, Any]:
        url = (self.verify_url or "").rstrip("/") + "/v1/siteverify"
        body = json.dumps({"secret": self.secret or "", "response": token, "sitekey": self.sitekey}).encode()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                j = json.loads(resp.read())
        except Exception as e:  # noqa: BLE001
            raise GuardError("VERIFY_ERROR") from e
        if not j.get("success"):
            raise GuardError(",".join(j.get("codes", ["TOKEN_INVALID"])))
        risk = int(j.get("risk", 0))
        if self.max_risk > 0 and risk > self.max_risk:
            raise GuardError("RISK_TOO_HIGH")
        return {
            "challenge": j.get("challenge"),
            "risk": risk,
            "issuedAt": j.get("issuedAt"),
            "expiresAt": j.get("expiresAt"),
        }


class GuardMiddleware:
    """WSGI middleware wrapper.

        app = GuardMiddleware(app, guard)
    """

    def __init__(self, app, guard: Guard):
        self.app = app
        self.guard = guard

    def __call__(self, environ, start_response):
        method = environ.get("REQUEST_METHOD", "GET")
        path = environ.get("PATH_INFO", "")
        header_key = "HTTP_" + self.guard.header.upper().replace("-", "_")
        token = environ.get(header_key)
        try:
            claims = self.guard.check(method, path, token)
            environ["argus.claims"] = claims
        except GuardError as e:
            payload = json.dumps({"ok": False, "error": "captcha_required", "code": e.code}).encode()
            start_response("403 Forbidden", [("Content-Type", "application/json"), ("Content-Length", str(len(payload)))])
            return [payload]
        return self.app(environ, start_response)
