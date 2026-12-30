import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const serverScript = process.env.ORDYN_TEST_DEV === "1" ? "dev" : "start";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  retries: 0,
  use: { baseURL: "http://127.0.0.1:43100" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run ${serverScript} -- --hostname 127.0.0.1 --port 43100`,
    url: "http://127.0.0.1:43100",
    reuseExistingServer: false,
    env: {
      APP_URL: "http://127.0.0.1:43100",
      ORDYN_AUTH_TEST: "1",
      BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
    },
    timeout: 120_000,
    stdout: "pipe",
  },
});
