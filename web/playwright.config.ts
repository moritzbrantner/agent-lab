import { defineConfig, devices } from "@playwright/test";

const port = process.env.PORT ?? "4188";
const url = `http://localhost:${port}/agent-lab/`;

export default defineConfig({
  testDir: "test",
  testMatch: "browser/*.spec.ts",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: url, actionTimeout: 10_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "bun run preview",
    env: { PORT: port },
    url,
    reuseExistingServer: false,
  },
});
