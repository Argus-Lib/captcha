//! Site configuration types — field-for-field mirror of @argus-lib/@argus-lib/captcha-server/config
//! so rust-server reads the same SQLite `sites` table that the CLI/admin write.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ProviderConfig {
    #[serde(rename = "appId")]
    pub app_id: Option<String>,
    #[serde(rename = "appSecret")]
    pub app_secret: Option<String>,
    pub options: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SiteDifficulty {
    #[serde(rename = "powBits")]
    pub pow_bits: Option<i64>,
    #[serde(rename = "sliderTolerancePx")]
    pub slider_tolerance_px: Option<i64>,
    #[serde(rename = "imageTargets")]
    pub image_targets: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SiteConfig {
    pub kid: String,
    pub secret: String,
    #[serde(rename = "ttlSec")]
    pub ttl_sec: Option<i64>,
    #[serde(rename = "tokenTtlSec")]
    pub token_ttl_sec: Option<i64>,
    pub mode: Option<String>,
    #[serde(rename = "tokenMode")]
    pub token_mode: Option<String>,
    pub provider: Option<String>,
    #[serde(rename = "providerConfig")]
    pub provider_config: Option<ProviderConfig>,
    #[serde(rename = "accessibleIps")]
    pub accessible_ips: Option<Vec<String>>,
    #[serde(rename = "allowedOrigins")]
    pub allowed_origins: Vec<String>,
    pub challenges: Vec<String>,
    pub difficulty: Option<SiteDifficulty>,
    pub disabled: bool,
}

impl SiteConfig {
    pub fn provider_kind(&self) -> &str {
        self.provider.as_deref().unwrap_or("argus")
    }
    pub fn token_mode(&self) -> &str {
        self.token_mode.as_deref().unwrap_or("signed")
    }
}

/// Admin grouped view (mirror of SiteView) — used by /admin/api.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteView {
    #[serde(rename = "siteKey")]
    pub site_key: String,
    pub integration: IntegrationView,
    pub provider: ProviderView,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationView {
    #[serde(rename = "siteSecret")]
    pub site_secret: String,
    pub kid: String,
    #[serde(rename = "tokenMode")]
    pub token_mode: String,
    #[serde(rename = "allowedOrigins")]
    pub allowed_origins: Vec<String>,
    #[serde(rename = "accessibleIps")]
    pub accessible_ips: Vec<String>,
    pub challenges: Vec<String>,
    #[serde(rename = "ttlSec", skip_serializing_if = "Option::is_none")]
    pub ttl_sec: Option<i64>,
    #[serde(rename = "tokenTtlSec", skip_serializing_if = "Option::is_none")]
    pub token_ttl_sec: Option<i64>,
    pub disabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderView {
    pub kind: String,
    #[serde(rename = "appId", skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    #[serde(rename = "appSecret", skip_serializing_if = "Option::is_none")]
    pub app_secret: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<serde_json::Value>,
}
