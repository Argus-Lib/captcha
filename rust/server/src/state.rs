//! Shared server state + helpers.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use argus_captcha::crypto::hkdf_sha256;
use argus_captcha::ticket::{derive_asset_key, derive_client_bind_key, derive_ticket_key};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;

use crate::config::SiteConfig;
use crate::store_config::SqliteStore;
use crate::store_mem::MemoryStore;

pub struct Config {
    pub master_key: Vec<u8>,
    pub ticket_key: Vec<u8>,
    pub asset_key: Vec<u8>,
    pub client_bind_key: Vec<u8>,
    pub public_url: String,
    pub pow_bits: i64,
    pub test_mode: bool,
    pub admin_token: Option<String>,
    pub mode: String,
}

impl Config {
    pub fn new(
        master_key_b64: &str,
        public_url: Option<String>,
        pow_bits: Option<i64>,
        test_mode: bool,
        admin_token: Option<String>,
    ) -> Result<Self, String> {
        let master_key = URL_SAFE_NO_PAD
            .decode(master_key_b64)
            .map_err(|_| "masterKey must be base64url".to_string())?;
        if master_key.len() != 32 {
            return Err("masterKey must be 32 bytes".into());
        }
        Ok(Self {
            ticket_key: derive_ticket_key(&master_key),
            asset_key: derive_asset_key(&master_key),
            client_bind_key: derive_client_bind_key(&master_key),
            master_key,
            public_url: public_url.unwrap_or_else(|| "http://localhost:8080".into()),
            pow_bits: pow_bits.unwrap_or(20),
            test_mode,
            admin_token,
            mode: "s".into(),
        })
    }
}

pub struct AppState {
    pub config: Config,
    pub sites: Mutex<HashMap<String, SiteConfig>>,
    pub store: MemoryStore,
    pub config_db: Option<Arc<SqliteStore>>,
}

pub type SharedState = Arc<AppState>;

impl AppState {
    pub fn site(&self, sitekey: &str) -> Option<SiteConfig> {
        self.sites.lock().unwrap().get(sitekey).cloned()
    }

    pub fn set_site(&self, sitekey: &str, site: SiteConfig) {
        self.sites.lock().unwrap().insert(sitekey.to_string(), site);
    }

    pub fn remove_site(&self, sitekey: &str) {
        self.sites.lock().unwrap().remove(sitekey);
    }

    pub fn all_sites(&self) -> HashMap<String, SiteConfig> {
        self.sites.lock().unwrap().clone()
    }
}

/// b64url-encode helper shared by routes.
pub fn b64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Derive a value from the master key for a custom label (unused hook kept for parity).
#[allow(dead_code)]
pub fn derive(master: &[u8], label: &str) -> Vec<u8> {
    hkdf_sha256(master, label, 32)
}
