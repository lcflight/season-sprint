import { defineConfig, devices } from "@playwright/test";
import { SITE } from "./tests/e2e/addresses.mjs";

// Click-through tests of the built website against a throwaway server and
// database (tests/e2e/serve.mjs). From the repo root:
//   pnpm --filter web run test:e2e
// and once before the first run:
//   pnpm --filter server run codegen
//   pnpm --filter web exec playwright install chromium webkit
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "*.e2e.js", // not *.spec.js, which Vitest would pick up
  outputDir: "./.e2e/results",
  // One baseline for every computer: these are text, not pictures.
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  timeout: 30_000,
  expect: { timeout: process.env.CI ? 10_000 : 5000 },
  use: {
    actionTimeout: 10_000,
    baseURL: SITE,
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "computer", testMatch: "computer.e2e.js", use: { ...devices["Desktop Chrome"] } },
    // The installed app on an iPhone. WebKit is what Safari runs on.
    { name: "iphone", testMatch: "phone.e2e.js", use: { ...devices["iPhone 15"], installed: true } },
  ],
  webServer: {
    command: "node tests/e2e/serve.mjs",
    url: SITE,
    timeout: 180_000,
    // Never test whatever else happens to be running on these ports.
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
  },
});
