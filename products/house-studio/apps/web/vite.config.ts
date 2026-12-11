import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

/** The short commit the build was made from, for crash reports and usage events (ADR 0014). */
function commit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "dev";
  }
}

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(`${version}+${commit()}`) },
  server: { port: 5173 },
  preview: { port: 4173 },
  build: {
    target: "es2022",
    // three's WebGPU build is large; splitting comes with lazy-loaded tools later.
    chunkSizeWarningLimit: 2500,
  },
});
