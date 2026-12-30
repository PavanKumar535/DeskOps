import { defineConfig, devices } from "@playwright/test";

const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL;
const localBaseURL = "http://127.0.0.1:5174";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1, // Serial execution to preserve clean database lifecycle transitions
  timeout: 30000,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    baseURL: externalBaseURL || localBaseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: externalBaseURL
    ? undefined
    : [
        {
          command: "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5174 --strictPort",
          url: localBaseURL,
          reuseExistingServer: false,
          timeout: 30_000,
          env: {
            VITE_API_URL: localBaseURL,
            VITE_E2E_PROXY: "true",
            VITE_ENABLE_TEST_LOGINS: "true",
          },
        },
        {
          command: "npm run build && node dist/server.js",
          cwd: "../backend",
          url: "http://127.0.0.1:5002/health",
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            PORT: "5002",
            CORS_ORIGIN: "http://localhost:5173,http://127.0.0.1:5174",
            REDIS_URL: "",
          },
        },
      ],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
