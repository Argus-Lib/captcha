# captcha-schema — Argus CAPTCHA config database schema

Canonical schema for the Argus CAPTCHA shared site-config database (SQLite).
The `argus` CLI can read this directory (or pull it from a git URL) to
initialize the DB, and the node + rust API servers read the same file. The
schema is also mirrored at `captcha-server/node-server/src/config/schema.sql`
and `captcha-server/rust-server/server/src/schema.sql`.

## Contents

| File | Purpose |
|---|---|
| `schema.sql` | Canonical, idempotent DDL (`CREATE TABLE IF NOT EXISTS …`) |
| `schema.json` | Metadata the CLI reads (version, tables) |
| `migrations/` | Incremental changes (future) |

## Use from the CLI

```bash
# init pulls the default schema repo (or a local copy) and creates the DB
argus captcha db init --schema-repo ./captcha-schema   # or a git URL

# or point at a local checkout / refresh the cached copy
argus init --schema-repo ./captcha-schema
argus schema pull
argus schema show
```

`argus init --offline` uses the CLI's bundled fallback schema instead of pulling.
