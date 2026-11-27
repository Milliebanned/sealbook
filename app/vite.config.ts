import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The app reads ../deployments/diana.json, the public record of the testnet deployment.
export default defineConfig({
  plugins: [react()],
  base: "./",
  server: { fs: { allow: [".."] } },
});
