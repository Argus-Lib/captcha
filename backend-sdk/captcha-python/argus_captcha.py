"""Argus CAPTCHA — Python offline token verifier (zero dependencies).

Verify an Argus token using only the site secret. Mirrors spec/token.md.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass, field
from typing import Any, Callable

PREFIX = "argus."


def _b64url_decode(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


def _b64url_encode(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode("ascii").rstrip("=")


@dataclass
class VerifyOptions:
    now: int | None = None
    skew_sec: int = 60
    sitekey: str | None = None
    cdata: str | None = None
    client_id: str | None = None
    client_bind_key: bytes | None = None
    keys: dict[str, str] | None = None
    replay_store: Callable[[str, int], bool] | None = None


@dataclass
class VerifyResult:
    valid: bool
    code: str | None = None
    claims: dict[str, Any] | None = None


def verify_token(token: str, secret: str, options: VerifyOptions | None = None) -> VerifyResult:
    opts = options or VerifyOptions()

    # 1. structure: argus.v1.<payload>.<sig> => 4 segments
    parts = token.split(".")
    if len(parts) != 4 or parts[0] != "argus" or parts[1] != "v1":
        return VerifyResult(False, "TOKEN_MALFORMED")
    payload_b64, sig_b64 = parts[2], parts[3]

    # 2. signature (constant-time); select secret by kid if a key map is supplied
    chosen = secret
    if opts.keys:
        try:
            kid = json.loads(_b64url_decode(payload_b64)).get("kid")
        except Exception:
            return VerifyResult(False, "TOKEN_MALFORMED")
        if not isinstance(kid, str) or kid not in opts.keys:
            return VerifyResult(False, "TOKEN_UNKNOWN_KID")
        chosen = opts.keys[kid]
    if not chosen:
        return VerifyResult(False, "TOKEN_MALFORMED")

    signing_input = ("argus.v1." + payload_b64).encode("utf-8")
    expected = hmac.new(chosen.encode("utf-8"), signing_input, hashlib.sha256).digest()
    try:
        sig = _b64url_decode(sig_b64)
    except Exception:
        return VerifyResult(False, "TOKEN_MALFORMED")
    if not hmac.compare_digest(sig, expected):
        return VerifyResult(False, "TOKEN_BAD_SIGNATURE")

    # 3. parse claims (after signature)
    try:
        claims = json.loads(_b64url_decode(payload_b64))
    except Exception:
        return VerifyResult(False, "TOKEN_MALFORMED")

    # 4. claim validity
    if (
        claims.get("v") != 1
        or claims.get("iss") != "argus"
        or not isinstance(claims.get("sk"), str)
        or not isinstance(claims.get("iat"), int)
        or not isinstance(claims.get("exp"), int)
        or not isinstance(claims.get("rs"), int)
    ):
        return VerifyResult(False, "TOKEN_MALFORMED")

    # 5. time window
    now = opts.now if opts.now is not None else int(time.time())
    if now > claims["exp"] + opts.skew_sec:
        return VerifyResult(False, "TOKEN_EXPIRED")
    if now + opts.skew_sec < claims["iat"]:
        return VerifyResult(False, "TOKEN_NOT_YET_VALID")

    # 6. sitekey
    if opts.sitekey is not None and claims["sk"] != opts.sitekey:
        return VerifyResult(False, "TOKEN_WRONG_SITEKEY")

    # 7. cdata binding
    if opts.cdata is not None:
        expected_cd = _b64url_encode(hashlib.sha256(opts.cdata.encode("utf-8")).digest())
        if claims.get("cd") != expected_cd:
            return VerifyResult(False, "TOKEN_CDATA_MISMATCH")

    # 8. client binding
    if opts.client_id is not None and opts.client_bind_key is not None:
        expected_cb = _b64url_encode(hmac.new(opts.client_bind_key, opts.client_id.encode("utf-8"), hashlib.sha256).digest())[:16]
        if claims.get("cb") != expected_cb:
            return VerifyResult(False, "TOKEN_CLIENT_MISMATCH")

    # 9. replay store
    if opts.replay_store is not None:
        ttl = max(1, claims["exp"] - now + opts.skew_sec)
        try:
            fresh = opts.replay_store(claims["jti"], ttl)
        except Exception:
            return VerifyResult(False, "TOKEN_REPLAY_STORE_ERROR")
        if not fresh:
            return VerifyResult(False, "TOKEN_REPLAYED")

    return VerifyResult(True, None, claims)
