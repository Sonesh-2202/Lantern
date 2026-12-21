import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  base: "./",
  resolve: {
    alias: {
      "@lantern-core": path.resolve(__dirname, "../packages/core/src"),
    },
  },
  build: {
    outDir: path.resolve(__dirname, "../sites/hub/app"),
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: path.resolve(__dirname, "src/main.jsx"),
      // Keep the runtime and hub session modules external so Vite never bundles or mutates them.
      external: (id) =>
        id.startsWith("../runtime/") ||
        id.startsWith("./runtime/") ||
        id.startsWith("../fonts/") ||
        id === "../hub-session.js" ||
        id === "../lib/index.js" ||
        id === "../../lib/index.js",
      output: {
        entryFileNames: "hub.js",
        chunkFileNames: "chunks/[name]-[hash].js",
        paths: (id) => {
          const norm = id.replace(/\\/g, "/");
          if (norm.endsWith("/lib/index.js")) return "../lib/index.js";
          if (norm.endsWith("/hub-session.js")) return "../hub-session.js";
          const rtMatch = norm.match(/\/runtime\/.+$/);
          if (rtMatch) return `..${rtMatch[0]}`;
          return id;
        },
        assetFileNames: (info) =>
          info.name && info.name.endsWith(".css") ? "hub.css" : "assets/[name]-[hash][extname]",
      },
    },
  },
});
