import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  workers: 1,
  use: {
    ignoreHTTPSErrors: true,
    browserName: "webkit",
    baseURL: "https://localhost:18887",
    viewport: { width: 1024, height: 768 },
  },
  webServer: {
    command: "npm run build && node scripts/test-server.mjs",
    url: "https://localhost:18887",
    ignoreHTTPSErrors: true,
    timeout: 30000,
  },
});
