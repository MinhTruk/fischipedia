import { defineConfig } from "vite";

// Relative base so the build works from a GitHub Pages repository subpath.
export default defineConfig({
  base: "./",
  build: {
    target: "es2020",
    assetsDir: "assets",
    chunkSizeWarningLimit: 900,
  },
});
