import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "boat-storage-radar-mcp",
    compatibilityDate: "2026-09-21",
    entrypoint: "./src/index.ts",
    domains: ["mcp.boatstorageradar.com"],
    observability: {
      enabled: true
    }
  }
});
