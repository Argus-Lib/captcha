-- Argus captcha shared configuration schema.
-- One row per site. Read by node-server + rust-server (hot reload), written by
-- the CLI and captcha-admin. Mirrored field-for-field by rust/core.
-- Persist this as a real SQLite file shared by all processes (last-writer-wins
-- per the whole file; config edits are infrequent).
CREATE TABLE IF NOT EXISTS sites (
  sitekey             TEXT PRIMARY KEY,
  provider            TEXT NOT NULL DEFAULT 'argus',
  secret              TEXT NOT NULL,
  kid                 TEXT NOT NULL DEFAULT 'k_default',
  allowed_origins     TEXT NOT NULL DEFAULT '["*"]',                         -- JSON string[]
  challenges          TEXT NOT NULL DEFAULT '["behavior","pow","slider","image"]', -- JSON string[]
  provider_app_id     TEXT,
  provider_app_secret TEXT,
  provider_options    TEXT,                                                  -- JSON object
  accessible_ips      TEXT NOT NULL DEFAULT '[]',                            -- JSON string[]
  token_mode          TEXT NOT NULL DEFAULT 'signed',
  ttl_sec             INTEGER,
  token_ttl_sec       INTEGER,
  mode                TEXT,                                                  -- 'stateless' | 'central' | NULL
  difficulty          TEXT,                                                  -- JSON object
  disabled            INTEGER NOT NULL DEFAULT 0,
  updated_at          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sites_updated_at ON sites(updated_at);
