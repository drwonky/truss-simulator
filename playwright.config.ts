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
  // Each test runs a WebGL canvas in software rendering; too many at once starve each other.
  workers: process.env.CI ? 2 : 4,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    channel: 'chrome',
    headless: true,
    trace: 'off',
    screenshot: 'only-on-failure',
    viewport: { width: 1200, height: 900 },
    // CI runners have no GPU: allow Chrome's software WebGL (SwiftShader), which newer Chrome
    // versions no longer fall back to on their own.
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] },
  },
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
