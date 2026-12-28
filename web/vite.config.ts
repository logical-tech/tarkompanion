import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://127.0.0.1:3210";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The Forge wants code that can be read
  build: { minify: false, cssMinify: false },
  server: { proxy: { "/api": server, "/icons": server, "/ws": { target: "ws://127.0.0.1:3210", ws: true } } },
});
