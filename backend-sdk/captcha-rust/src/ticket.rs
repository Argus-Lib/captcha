//! Encrypted challenge tickets & asset tokens (mirrors backend-sdk/captcha-nodejs/src/ticket.ts).
//!
//!   argus.ch.v1.<iv_b64url>.<ct_b64url>   (challenge ticket, 5 segments)
//!   argus.as.v1.<iv_b64url>.<ct_b64url>   (asset token)
//!
//! AES-256-GCM with a per-purpose HKDF-derived key and AAD binding (sitekey/type).
use serde::{Deserialize, Serialize};

use crate::crypto::{aes_gcm_open, aes_gcm_seal, b64url_decode, b64url_encode, hkdf_sha256};

pub const TICKET_TAG: &str = "argus.ch.v1";
pub const ASSET_TAG: &str = "argus.as.v1";
pub const TICKET_KEY_LABEL: &str = "argus/ticket/v1";
pub const ASSET_KEY_LABEL: &str = "argus/asset/v1";
pub const CLIENT_BIND_LABEL: &str = "argus/client-bind/v1";

pub fn derive_ticket_key(master: &[u8]) -> Vec<u8> {
    hkdf_sha256(master, TICKET_KEY_LABEL, 32)
}
pub fn derive_asset_key(master: &[u8]) -> Vec<u8> {
    hkdf_sha256(master, ASSET_KEY_LABEL, 32)
}
pub fn derive_client_bind_key(master: &[u8]) -> Vec<u8> {
    hkdf_sha256(master, CLIENT_BIND_LABEL, 32)
}

/// The (secret) answer carried only inside the encrypted ticket.
/// `ans` varies by challenge; stored as arbitrary JSON so the core crate does
/// not need to know each challenge's shape.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChallengeTicket {
    pub v: i64,
    pub sk: String,
    pub ch: String,
    pub jti: String,
    pub iat: i64,
    pub exp: i64,
    #[serde(default)]
    pub risk: i64,
    #[serde(default)]
    pub attempts: i64,
    pub ans: serde_json::Value,
    pub seed: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tk: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetTicket {
    pub v: i64,
    pub sk: String,
    pub ch: String,
    pub seed: String,
    pub w: i64,
    pub h: i64,
    pub variant: String,
    pub exp: i64,
}

pub fn ticket_aad(sitekey: &str, ch_type: &str) -> String {
    format!("{TICKET_TAG}|{sitekey}|{ch_type}")
}
pub fn asset_aad(sitekey: &str) -> String {
    format!("{ASSET_TAG}|{sitekey}")
}

fn seal<T: Serialize>(tag: &str, key: &[u8], aad: &str, obj: &T) -> String {
    let plaintext = serde_json::to_vec(obj).expect("serialize ticket");
    let (iv, ct) = aes_gcm_seal(key, aad.as_bytes(), &plaintext);
    format!("{tag}.{}.{}", b64url_encode(&iv), b64url_encode(&ct))
}

fn open<T: for<'de> Deserialize<'de>>(tag: &str, key: &[u8], aad: &str, token: &str) -> Option<T> {
    let tag_segs: Vec<&str> = tag.split('.').collect();
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != tag_segs.len() + 2 {
        return None;
    }
    for (i, seg) in tag_segs.iter().enumerate() {
        if parts[i] != *seg {
            return None;
        }
    }
    let iv = b64url_decode(parts[tag_segs.len()])?;
    let ct = b64url_decode(parts[tag_segs.len() + 1])?;
    if iv.len() != 12 || ct.len() < 16 {
        return None;
    }
    let plaintext = aes_gcm_open(key, &iv, aad.as_bytes(), &ct)?;
    serde_json::from_slice(&plaintext).ok()
}

pub fn seal_ticket(master: &[u8], t: &ChallengeTicket) -> String {
    let key = derive_ticket_key(master);
    seal(TICKET_TAG, &key, &ticket_aad(&t.sk, &t.ch), t)
}

pub fn open_ticket(
    master: &[u8],
    token: &str,
    sitekey: &str,
    ch_type: &str,
) -> Option<ChallengeTicket> {
    let key = derive_ticket_key(master);
    open(TICKET_TAG, &key, &ticket_aad(sitekey, ch_type), token)
}

pub fn seal_asset(master: &[u8], a: &AssetTicket) -> String {
    let key = derive_asset_key(master);
    seal(ASSET_TAG, &key, &asset_aad(&a.sk), a)
}

pub fn open_asset(master: &[u8], token: &str, sitekey: &str) -> Option<AssetTicket> {
    let key = derive_asset_key(master);
    open(ASSET_TAG, &key, &asset_aad(sitekey), token)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticket() -> ChallengeTicket {
        ChallengeTicket {
            v: 1,
            sk: "ark_live_demo".into(),
            ch: "slider".into(),
            jti: "abc".into(),
            iat: 100,
            exp: 220,
            risk: 0,
            attempts: 0,
            ans: serde_json::json!({"x": 182, "tol": 9}),
            seed: "deadbeef".into(),
            tk: None,
        }
    }

    #[test]
    fn ticket_roundtrips_with_correct_aad() {
        let mk = vec![7u8; 32];
        let t = ticket();
        let tok = seal_ticket(&mk, &t);
        assert!(tok.starts_with("argus.ch.v1."));
        assert_eq!(tok.split('.').count(), 5);
        let got = open_ticket(&mk, &tok, "ark_live_demo", "slider").expect("open");
        assert_eq!(got.ans, t.ans);
    }

    #[test]
    fn wrong_aad_fails() {
        let mk = vec![7u8; 32];
        let tok = seal_ticket(&mk, &ticket());
        assert!(open_ticket(&mk, &tok, "ark_live_demo", "pow").is_none()); // wrong type
        assert!(open_ticket(&mk, &tok, "ark_other", "slider").is_none()); // wrong site
        assert!(open_ticket(&[9u8; 32], &tok, "ark_live_demo", "slider").is_none());
        // wrong key
    }

    #[test]
    fn asset_roundtrips() {
        let mk = vec![3u8; 32];
        let a = AssetTicket {
            v: 1,
            sk: "ark_x".into(),
            ch: "slider".into(),
            seed: "ff".into(),
            w: 340,
            h: 170,
            variant: "bg".into(),
            exp: 999,
        };
        let tok = seal_asset(&mk, &a);
        assert_eq!(open_asset(&mk, &tok, "ark_x").unwrap().variant, "bg");
        assert!(open_asset(&mk, &tok, "ark_y").is_none());
    }
}
