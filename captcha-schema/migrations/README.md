# Migrations

`schema.sql` at the repo root is the canonical, idempotent DDL for a fresh DB.
Incremental changes for existing databases go here as `NNNN_<name>.sql` files
(applied in lexical order). The CLI applies `schema.sql` on init.
