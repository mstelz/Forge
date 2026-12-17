import { defineConfig } from "@playwright/test";

// Offline navigation needs the production service worker. Run with
// bun run test:e2e --config=playwright.recovery.config.ts
const port = 39775;
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: "./tests/recovery",
  workers: 1,
  timeout: 60_000,
  use: { baseURL, viewport: { width: 390, height: 844 } },
  webServer: {
    command: "bun run build && bun run start",
    env: { NODE_ENV: "production", FORGE_DB_PATH: ":memory:", PORT: String(port) },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
