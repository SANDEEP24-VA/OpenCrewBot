import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 3100;
const dataDir = process.env.PW_OPENCREWBOT_DATA_DIR || join(tmpdir(), `opencrewbot-e2e-${process.pid}`);

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [["list"], ["./tests/e2e-reporter.mjs"]],
  outputDir: "test-results",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: "chromium",
    channel: process.env.PW_CHROME_CHANNEL || "chrome",
    headless: true,
    viewport: { width: 1280, height: 800 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: process.env.PW_VIDEO === "on" ? "on" : "retain-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  webServer: {
    command: `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/bootstrap`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      OPENCREWBOT_DATA_DIR: dataDir,
    },
  },
});
