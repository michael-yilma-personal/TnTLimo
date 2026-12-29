import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for tour checkout.
 *
 * `npm run test:e2e` starts scripts/e2e-server.sh, which runs the dev server on
 * port 3100 against the LOCAL throwaway database (never production), with
 * Stripe TEST keys and `stripe listen` forwarding webhooks. See that script
 * for the safety checks.
 *
 * The tests pay with Stripe's test card on the real hosted Checkout page, so
 * they need internet access and take a few minutes.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "./e2e",
  // The tests share one database and one vehicle; run them in order.
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  // The Next dev server restarts itself now and then when its memory runs
  // high, which drops the request in flight. A retry starts the whole ordered
  // run again on the fresh server.
  retries: 2,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "scripts/e2e-server.sh",
    // An API URL on purpose: it only answers 200 once the whole dev server
    // (including the request proxy, which compiles on first use) is warm.
    url: `http://localhost:${PORT}/api/tours/availability?product=best-of-la`,
    reuseExistingServer: true,
    timeout: 180_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
