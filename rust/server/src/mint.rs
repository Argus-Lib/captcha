//! Token minting after a successful judge (mirror of helpers.ts mintToken).
use argus_captcha::crypto::{b64url_encode, sha256};
use argus_captcha::token::{sign, SignInput};
use serde_json::json;

use crate::challenges::new_jti;
use crate::config::SiteConfig;
use crate::state::AppState;

pub struct MintedToken {
    pub token: String,
    pub expires_at: i64,
}

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn mint_token(
    state: &AppState,
    site: &SiteConfig,
    sitekey: &str,
    ch_type: &str,
    risk: i64,
    cdata: Option<&str>,
) -> MintedToken {
    let now = now_unix();
    let token_ttl = site.token_ttl_sec.unwrap_or(300).clamp(60, 900);
    let exp = now + token_ttl;
    let rs = risk.clamp(0, 100);

    if site.token_mode() == "opaque" {
        let mut b = [0u8; 32];
        use rand::RngCore;
        rand::thread_rng().fill_bytes(&mut b);
        let token = format!("opt_{}", b64url_encode(&b));
        let stored = json!({
            "sk": sitekey, "ch": ch_type, "rs": rs, "iat": now, "exp": exp,
            "cd": cdata,
        })
        .to_string();
        state
            .store
            .set(&format!("argus:ot:{token}"), &stored, token_ttl as u64);
        return MintedToken {
            token,
            expires_at: exp,
        };
    }

    let input = SignInput {
        kid: site.kid.clone(),
        sk: sitekey.to_string(),
        ch: ch_type.to_string(),
        mode: state.config.mode.clone(),
        iat: now,
        exp,
        jti: new_jti(),
        rs,
        cd: cdata.map(|c| b64url_encode(&sha256(c.as_bytes()))),
        cb: None,
    };
    MintedToken {
        token: sign(&input, &site.secret),
        expires_at: exp,
    }
}
