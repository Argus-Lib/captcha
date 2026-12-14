import { cpSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

// Resolve relative to this config file (not the CWD that runs tsup).
const root = fileURLToPath(new URL("./", import.meta.url));
const dist = fileURLToPath(new URL("./dist/", import.meta.url));

export default defineConfig({
  entry: { main: "src/main.ts", index: "src/index.ts" },
  format: ["esm"],
  target: "es2022",
  dts: { entry: "src/index.ts" },
  clean: true,
  sourcemap: true,
  external: ["sql.js"],
  // Copy templates + static assets next to the compiled code so the runtime
  // paths (resolved from import.meta.url) work identically in dev and build.
  async onSuccess() {
    mkdirSync(dist, { recursive: true });
    for (const dir of ["views", "public"])
      cpSync(`${root}${dir}`, `${dist}${dir}`, { recursive: true });
  },
});
