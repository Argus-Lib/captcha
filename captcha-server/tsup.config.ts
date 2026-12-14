import { defineConfig } from "tsup";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("./src/", import.meta.url));
const dist = fileURLToPath(new URL("./dist/", import.meta.url));

export default defineConfig({
  entry: {
    index: "src/index.ts",
    main: "src/main.ts",
    // Shared site-config submodule, consumed by captcha-admin + the CLI as
    // `@argus-lib/captcha-server/config`.
    "config/index": "src/config/index.ts",
  },
  format: ["esm"],
  target: "es2022",
  dts: true,
  clean: true,
  sourcemap: true,
  external: ["@napi-rs/canvas", "ioredis", "sql.js"],
  // schema.sql is read at runtime via import.meta.url. store.ts is bundled into
  // dist/index.js, dist/main.js AND dist/config/index.js; the schema must sit
  // next to each chunk that references it (all in dist/ or dist/config/).
  async onSuccess() {
    copyFileSync(`${src}config/schema.sql`, `${dist}config/schema.sql`);
    copyFileSync(`${src}config/schema.sql`, `${dist}schema.sql`);
  },
});
