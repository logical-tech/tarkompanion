import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Another one can be named to try things out */
const server = process.env.SITE ?? "http://127.0.0.1:3210";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The Forge wants code that can be read
  build: { minify: false, cssMinify: false },
  server: { proxy: { "/api": { target: server, changeOrigin: false }, "/icons": server, "/ws": { target: server.replace("http", "ws"), ws: true, changeOrigin: false } } },
});
