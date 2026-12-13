import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", main: "src/main.ts" },
  format: ["esm"],
  target: "es2022",
  dts: { entry: "src/index.ts" },
  clean: true,
  sourcemap: true,
  external: ["@napi-rs/canvas", "ioredis"],
});
