import { defineConfig } from "vite";
import { resolve } from "node:path";
export default defineConfig({
  base: "./",
  publicDir: "generated",
  worker: { format: "iife" },
  server: {
    fs: { allow: [resolve(__dirname), resolve(__dirname, "../examples")] },
  },
  // Inline Monaco's quick-fix icons so the copied offline file has no font dependency.
  build: { assetsInlineLimit: 100000, chunkSizeWarningLimit: 3100 },
});
