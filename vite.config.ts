import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  resolve: {
    alias: {
      "dotenv/config": path.resolve(__dirname, "src/shims/empty-browser.ts"),
      dotenv: path.resolve(__dirname, "src/shims/empty-browser.ts"),
      pg: path.resolve(__dirname, "src/shims/empty-browser.ts"),
    },
  },
  define: {
    "process.env": {},
    "process.argv": [],
    "process.versions": {},
    "process.platform": JSON.stringify("browser"),
    "process.cwd": "(() => '/')",
  },
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    sourcemap: false,
  },
});
