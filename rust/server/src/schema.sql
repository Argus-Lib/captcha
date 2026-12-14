-- Mirrors captcha-config/src/schema.sql. Kept in sync manually; the Rust store
-- uses include_str! so the compiled binary is self-contained. Both servers read
-- and write this exact table.
CREATE TABLE IF NOT EXISTS sites (
  sitekey             TEXT PRIMARY KEY,
  provider            TEXT NOT NULL DEFAULT 'argus',
  secret              TEXT NOT NULL,
  kid                 TEXT NOT NULL DEFAULT 'k_default',
  allowed_origins     TEXT NOT NULL DEFAULT '["*"]',
  challenges          TEXT NOT NULL DEFAULT '["behavior","pow","slider","image"]',
  provider_app_id     TEXT,
  provider_app_secret TEXT,
  provider_options    TEXT,
  accessible_ips      TEXT NOT NULL DEFAULT '[]',
  token_mode          TEXT NOT NULL DEFAULT 'signed',
  ttl_sec             INTEGER,
  token_ttl_sec       INTEGER,
  mode                TEXT,
  difficulty          TEXT,
  disabled            INTEGER NOT NULL DEFAULT 0,
  updated_at          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sites_updated_at ON sites(updated_at);
