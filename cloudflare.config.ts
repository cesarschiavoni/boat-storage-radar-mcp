import { defineConfig, bindings } from "cf/config";

export default defineConfig({
  worker: {
    name: "boat-storage-radar-mcp",
    compatibilityDate: "2026-09-21",
    entrypoint: "./src/index.ts",
    domains: ["mcp.boatstorageradar.com"],
    env: {
      LEADS_KV: bindings.kv({ id: "575c583ca8c24dd3a3430a00003f51ad" }),
      INTENT_ROUTER_URL: bindings.text("https://router.calibmcp.com")
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true
      }
    }
  }
});
