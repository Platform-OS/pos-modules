import { defineConfig, devices } from '@playwright/test';
import process from 'process';

/**
 * E2E suite for pos-module-cx-feedback, run against a staging instance with the
 * example app (MPKIT_URL in CI). UI flows are added with the UI tickets (CX-11+).
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: process.env.MPKIT_URL || 'https://cx-dev.staging.oregon.platform-os.com',
    screenshot: { mode: 'only-on-failure', fullPage: true },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'test', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
});
