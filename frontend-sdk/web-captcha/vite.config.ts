import { resolve } from "node:path";
import { defineConfig } from "vite";

// Builds a single SDK bundle: dist/index.js (ESM) for sites to import or load
// via <script>. It renders the widget inline in the host page (no separate
// widget page/iframe). CSS is bundled and injected automatically.
export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "index.js",
    },
    rollupOptions: {
      output: {
        entryFileNames: "index.js",
        // Stable worker name (the PoW worker is lazily imported).
        assetFileNames: (info) => {
          if (info.name?.endsWith(".css")) return "argus.css";
          if (info.name?.includes("worker")) return "pow.worker.js";
          return "[name][extname]";
        },
      },
    },
    minify: "esbuild",
    emptyOutDir: true,
  },
  worker: { format: "es" },
  resolve: {
    alias: { "@": resolve(__dirname, "src") },
  },
});
