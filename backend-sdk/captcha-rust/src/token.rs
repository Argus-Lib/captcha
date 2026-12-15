//! Token signing + verification (mirrors backend-sdk/captcha-nodejs/src/token.ts and spec/token.md).
//!
//!   argus.v1.<payload_b64url>.<sig_b64url>
//!   sig = base64url_no_pad(HMAC_SHA256(secret, "argus.v1." + payload_b64url))
//! The signature is over the *received* payload string, verified before parse.
use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::crypto::{b64url_decode, b64url_encode, ct_eq, hmac_sha256, sha256};

const PREFIX: &str = "argus.v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Claims {
    pub v: i64,
    pub iss: String,
    pub kid: String,
    pub sk: String,
    pub ch: String,
    pub mode: String,
    pub iat: i64,
    pub exp: i64,
    pub jti: String,
    pub rs: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cb: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    Malformed,
    BadSignature,
    UnknownKid,
    Expired,
    NotYetValid,
    WrongSitekey,
    CdataMismatch,
    ClientMismatch,
    Replayed,
    ReplayStoreError,
}

impl VerifyError {
    pub fn code(&self) -> &'static str {
        match self {
            VerifyError::Malformed => "TOKEN_MALFORMED",
            VerifyError::BadSignature => "TOKEN_BAD_SIGNATURE",
            VerifyError::UnknownKid => "TOKEN_UNKNOWN_KID",
            VerifyError::Expired => "TOKEN_EXPIRED",
            VerifyError::NotYetValid => "TOKEN_NOT_YET_VALID",
            VerifyError::WrongSitekey => "TOKEN_WRONG_SITEKEY",
            VerifyError::CdataMismatch => "TOKEN_CDATA_MISMATCH",
            VerifyError::ClientMismatch => "TOKEN_CLIENT_MISMATCH",
            VerifyError::Replayed => "TOKEN_REPLAYED",
            VerifyError::ReplayStoreError => "TOKEN_REPLAY_STORE_ERROR",
        }
    }
}

#[derive(Default, Clone)]
pub struct VerifyOptions {
    pub now: Option<i64>,
    pub skew_sec: Option<i64>,
    pub sitekey: Option<String>,
    pub cdata: Option<String>,
    pub client_id: Option<String>,
    pub client_bind_key: Option<Vec<u8>>,
    pub keys: Option<HashMap<String, String>>,
}

/// Input used to mint a token (mirrors the node SignInput).
#[derive(Debug, Clone)]
pub struct SignInput {
    pub kid: String,
    pub sk: String,
    pub ch: String,
    pub mode: String,
    pub iat: i64,
    pub exp: i64,
    pub jti: String,
    pub rs: i64,
    pub cd: Option<String>,
    pub cb: Option<String>,
}

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Sign a token. `cd`/`cb` are appended after the required claims (deterministic order).
pub fn sign(input: &SignInput, secret: &str) -> String {
    let claims = Claims {
        v: 1,
        iss: "argus".into(),
        kid: input.kid.clone(),
        sk: input.sk.clone(),
        ch: input.ch.clone(),
        mode: input.mode.clone(),
        iat: input.iat,
        exp: input.exp,
        jti: input.jti.clone(),
        rs: input.rs,
        cd: input.cd.clone(),
        cb: input.cb.clone(),
    };
    let payload = serde_json::to_vec(&claims).expect("serialize claims");
    let payload_b64 = b64url_encode(&payload);
    let sig = hmac_sha256(
        secret.as_bytes(),
        format!("{PREFIX}.{payload_b64}").as_bytes(),
    );
    format!("{PREFIX}.{payload_b64}.{}", b64url_encode(&sig))
}

pub fn verify(token: &str, secret: &str, opts: &VerifyOptions) -> Result<Claims, VerifyError> {
    // 1. structure
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 4 || parts[0] != "argus" || parts[1] != "v1" {
        return Err(VerifyError::Malformed);
    }
    let payload_b64 = parts[2];
    let sig_b64 = parts[3];

    // 2. pick secret (kid map or single); verify signature over received payload.
    let chosen: String = if let Some(keys) = &opts.keys {
        if keys.is_empty() {
            secret.to_string()
        } else {
            let raw = b64url_decode(payload_b64).ok_or(VerifyError::Malformed)?;
            let peek: serde_json::Value =
                serde_json::from_slice(&raw).map_err(|_| VerifyError::Malformed)?;
            let kid = peek
                .get("kid")
                .and_then(|v| v.as_str())
                .ok_or(VerifyError::Malformed)?;
            keys.get(kid).cloned().ok_or(VerifyError::UnknownKid)?
        }
    } else {
        secret.to_string()
    };
    if chosen.is_empty() {
        return Err(VerifyError::Malformed);
    }

    let expected = hmac_sha256(
        chosen.as_bytes(),
        format!("{PREFIX}.{payload_b64}").as_bytes(),
    );
    let sig = b64url_decode(sig_b64).ok_or(VerifyError::Malformed)?;
    if !ct_eq(&sig, &expected) {
        return Err(VerifyError::BadSignature);
    }

    // 3/4. parse after signature; validate claims
    let raw = b64url_decode(payload_b64).ok_or(VerifyError::Malformed)?;
    let c: Claims = serde_json::from_slice(&raw).map_err(|_| VerifyError::Malformed)?;
    if c.v != 1 || c.iss != "argus" || c.sk.is_empty() {
        return Err(VerifyError::Malformed);
    }

    // 5. time window
    let now = opts.now.unwrap_or_else(now_unix);
    let skew = opts.skew_sec.unwrap_or(60);
    if now > c.exp + skew {
        return Err(VerifyError::Expired);
    }
    if now + skew < c.iat {
        return Err(VerifyError::NotYetValid);
    }

    // 6. sitekey
    if let Some(sk) = &opts.sitekey {
        if &c.sk != sk {
            return Err(VerifyError::WrongSitekey);
        }
    }

    // 7. cdata binding
    if let Some(cdata) = &opts.cdata {
        let want = b64url_encode(&sha256(cdata.as_bytes()));
        match &c.cd {
            Some(cd) if ct_eq(cd.as_bytes(), want.as_bytes()) => {}
            _ => return Err(VerifyError::CdataMismatch),
        }
    }

    // 8. client binding: cb = base64url(HMAC(clientBindKey, clientId))[0..16]
    if let (Some(cid), Some(key)) = (&opts.client_id, &opts.client_bind_key) {
        let full = b64url_encode(&hmac_sha256(key, cid.as_bytes()));
        let want: String = full.chars().take(16).collect();
        match &c.cb {
            Some(cb) if ct_eq(cb.as_bytes(), want.as_bytes()) => {}
            _ => return Err(VerifyError::ClientMismatch),
        }
    }

    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> SignInput {
        SignInput {
            kid: "k_2026_01".into(),
            sk: "ark_live_demo".into(),
            ch: "slider".into(),
            mode: "s".into(),
            iat: 1_765_600_000,
            exp: 1_765_600_300,
            jti: "dG9rZW5qdGlleGFtcGxl".into(),
            rs: 18,
            cd: None,
            cb: None,
        }
    }

    #[test]
    fn sign_then_verify_roundtrip() {
        let secret = "ars_live_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c";
        let tok = sign(&sample(), secret);
        assert!(tok.starts_with("argus.v1."));
        let opts = VerifyOptions {
            now: Some(1_765_600_100),
            ..Default::default()
        };
        let c = verify(&tok, secret, &opts).expect("valid");
        assert_eq!(c.ch, "slider");
        assert_eq!(c.rs, 18);
    }

    #[test]
    fn tamper_and_expiry_fail() {
        let secret = "ars_live_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c";
        let tok = sign(&sample(), secret);
        // Flip a byte of the (decoded) signature so it stays valid base64 → BadSignature.
        let parts: Vec<&str> = tok.split('.').collect();
        let mut sig = b64url_decode(parts[3]).unwrap();
        sig[0] ^= 0xFF;
        let bad = format!("argus.v1.{}.{}", parts[2], b64url_encode(&sig));
        assert_eq!(
            verify(
                &bad,
                secret,
                &VerifyOptions {
                    now: Some(1_765_600_100),
                    ..Default::default()
                }
            )
            .unwrap_err(),
            VerifyError::BadSignature
        );
        // expired
        assert_eq!(
            verify(
                &tok,
                secret,
                &VerifyOptions {
                    now: Some(1_765_700_000),
                    ..Default::default()
                }
            )
            .unwrap_err(),
            VerifyError::Expired
        );
    }

    #[test]
    fn cdata_binding() {
        let secret = "s3cret";
        let mut input = sample();
        input.cd = Some(b64url_encode(&sha256(b"order:1")));
        let tok = sign(&input, secret);
        let ok = VerifyOptions {
            now: Some(1_765_600_100),
            cdata: Some("order:1".into()),
            ..Default::default()
        };
        assert!(verify(&tok, secret, &ok).is_ok());
        let bad = VerifyOptions {
            now: Some(1_765_600_100),
            cdata: Some("order:2".into()),
            ..Default::default()
        };
        assert_eq!(
            verify(&tok, secret, &bad).unwrap_err(),
            VerifyError::CdataMismatch
        );
    }
}
