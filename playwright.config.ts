import { defineConfig, devices } from "@playwright/test";
import { EMPTY_DIR, SEEDED_DIR } from "./e2e/fixtures/seed";
import { baseUrl, EMPTY_PORT, isRemote, LOCAL_PORT } from "./e2e/helpers";

// Local (default): `npm run test:e2e` builds the site and runs it twice with
// `next start`, against a seeded database and against an empty data folder.
// Deployment: `E2E_BASE_URL=https://… npm run test:e2e:remote` runs only the
// tests that compare the page with the site's own API (tests tagged @local
// are skipped). Both modes only read: GET requests and page loads.
const server = (port: number, dataDir: string) => ({
  command: `npx next start -p ${port} -H 127.0.0.1`,
  url: `http://127.0.0.1:${port}/`,
  env: { DATA_DIR: dataDir },
  reuseExistingServer: false,
  timeout: 60_000,
  stdout: "ignore" as const,
});

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/.results",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: "e2e/.report", open: "never" }]],
  grepInvert: isRemote ? /@local/ : undefined,
  use: {
    baseURL: baseUrl,
    locale: "en-GB",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } }, testIgnore: /mobile\.spec/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec/ },
  ],
  webServer: isRemote ? undefined : [server(LOCAL_PORT, SEEDED_DIR), server(EMPTY_PORT, EMPTY_DIR)],
});
