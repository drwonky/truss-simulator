import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests in headless Google Chrome (the system browser, channel 'chrome').
 * They build the app first (globalSetup) and test the built dist/index.html opened directly
 * from disk (file://) and served by `vite preview`, plus touch emulation.
 */
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: { channel: 'chrome', headless: true, trace: 'off', viewport: { width: 1200, height: 900 } },
  webServer: {
    command: 'npx vite preview --port 4319 --strictPort',
    url: 'http://localhost:4319/',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'desktop' },
    { name: 'touch', use: { hasTouch: true, isMobile: false, viewport: { width: 820, height: 1180 } } },
  ],
});
