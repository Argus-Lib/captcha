import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30000,
  retries: 0,
  use: {
    channel: "chrome",
    headless: true,
    baseURL: process.env.DEMO_URL ?? "http://localhost:5174",
  },
  reporter: [["list"]],
});
