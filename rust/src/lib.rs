//! Argus CAPTCHA offline token verifier. Mirrors spec/token.md.
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize)]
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cb: Option<String>,
    pub rs: i64,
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

#[derive(Default)]
pub struct VerifyOptions {
    pub now: Option<i64>,
    pub skew_sec: Option<i64>,
    pub sitekey: Option<String>,
    pub cdata: Option<String>,
    pub client_id: Option<String>,
    pub client_bind_key: Option<Vec<u8>>,
    pub keys: Option<std::collections::HashMap<String, String>>,
}

fn b64d(s: &str) -> Result<Vec<u8>, VerifyError> {
    URL_SAFE_NO_PAD.decode(s).map_err(|_| VerifyError::Malformed)
}

fn b64e(b: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(b)
}

pub fn verify(token: &str, secret: &str, opts: &VerifyOptions) -> Result<Claims, VerifyError> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 4 || parts[0] != "argus" || parts[1] != "v1" {
        return Err(VerifyError::Malformed);
    }
    let payload_b64 = parts[2];
    let sig_b64 = parts[3];

    let chosen: String = if let Some(keys) = &opts.keys {
        if keys.is_empty() {
            secret.to_string()
        } else {
            let raw = b64d(payload_b64)?;
            let peek: serde_json::Value = serde_json::from_slice(&raw).map_err(|_| VerifyError::Malformed)?;
            let kid = peek.get("kid").and_then(|v| v.as_str()).ok_or(VerifyError::Malformed)?;
            keys.get(kid).cloned().ok_or(VerifyError::UnknownKid)?
        }
    } else {
        secret.to_string()
    };
    if chosen.is_empty() {
        return Err(VerifyError::Malformed);
    }

    let mut mac = HmacSha256::new_from_slice(chosen.as_bytes()).map_err(|_| VerifyError::Malformed)?;
    mac.update(format!("argus.v1.{payload_b64}").as_bytes());
    let expected = mac.finalize().into_bytes();
    let sig = b64d(sig_b64)?;
    // constant-time compare
    if sig.len() != expected.len() || !constant_time_eq(&sig, &expected) {
        return Err(VerifyError::BadSignature);
    }

    let raw = b64d(payload_b64)?;
    let c: Claims = serde_json::from_slice(&raw).map_err(|_| VerifyError::Malformed)?;
    if c.v != 1 || c.iss != "argus" || c.sk.is_empty() {
        return Err(VerifyError::Malformed);
    }

    let skew = opts.skew_sec.unwrap_or(60);
    let now = opts.now.unwrap_or_else(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    });
    if now > c.exp + skew {
        return Err(VerifyError::Expired);
    }
    if now + skew < c.iat {
        return Err(VerifyError::NotYetValid);
    }
    if let Some(sk) = &opts.sitekey {
        if &c.sk != sk {
            return Err(VerifyError::WrongSitekey);
        }
    }
    if let Some(cdata) = &opts.cdata {
        let mut h = Sha256::new();
        h.update(cdata.as_bytes());
        let want = b64e(&h.finalize());
        if c.cd.as_deref() != Some(want.as_str()) {
            return Err(VerifyError::CdataMismatch);
        }
    }
    if let (Some(cid), Some(key)) = (&opts.client_id, &opts.client_bind_key) {
        let mut mac = HmacSha256::new_from_slice(key).map_err(|_| VerifyError::Malformed)?;
        mac.update(cid.as_bytes());
        let full = b64e(&mac.finalize().into_bytes());
        let want: String = full.chars().take(16).collect();
        if c.cb.as_deref() != Some(want.as_str()) {
            return Err(VerifyError::ClientMismatch);
        }
    }
    Ok(c)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
