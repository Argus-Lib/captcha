import { defineConfig } from "vite";
import { resolve } from "node:path";
import { copyFileSync, mkdirSync } from "node:fs";

// Builds:
//  1. dist/index.js  — host SDK (ESM) for sites to import / <script>
//  2. dist/widget.js + widget.html + widget.css — the iframe widget page
export default defineConfig({
  base: "./",
  worker: {
    format: "es",
  },
  build: {
    lib: {
      entry: { index: "src/index.ts", widget: "src/widget-main.ts" },
      formats: ["es"],
      fileName: (_fmt, name) => `${name}.js`,
    },
    rollupOptions: {
      output: {
        entryFileNames: "[name].js",
        // Stable, server-servable names. The PoW worker is lazily loaded via a
        // relative URL; keep it un-hashed so /v1/widget/pow.worker.js resolves.
        chunkFileNames: "[name].js",
        assetFileNames: (info) => {
          if (info.name?.endsWith(".css")) return "widget.css";
          if (info.name?.includes("worker")) return "pow.worker.js";
          return "[name][extname]";
        },
      },
    },
    // Minify with esbuild: widget.js is the cross-origin iframe bundle (was ~147KB
    // unminified); minification roughly cuts it ~3-4x. Keep entry names stable.
    minify: "esbuild",
    emptyOutDir: true,
  },
  plugins: [
    {
      name: "copy-widget-html",
      closeBundle() {
        try {
          mkdirSync("dist", { recursive: true });
          copyFileSync("src/widget.html", "dist/widget.html");
        } catch {
          /* noop */
        }
      },
    },
  ],
  resolve: {
    alias: { "@": resolve(__dirname, "src") },
  },
});
