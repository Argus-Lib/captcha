-- Argus CAPTCHA — canonical shared config database schema.
--
-- Source of truth: this repo (captcha-schema). The `argus` CLI pulls this schema
-- to initialize the config DB, and the node + rust API servers read the same
-- SQLite file (captcha-server/src/config/schema.sql and rust/server/src/schema.sql
-- mirror these tables). One row per site.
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
