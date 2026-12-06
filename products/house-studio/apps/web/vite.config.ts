import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  preview: { port: 4173 },
  build: {
    target: "es2022",
    // three's WebGPU build is large; splitting comes with lazy-loaded tools later.
    chunkSizeWarningLimit: 2500,
  },
});
