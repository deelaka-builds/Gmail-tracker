import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Test browser lives inside this folder (downloaded by `npx playwright install chromium`).
process.env.PLAYWRIGHT_BROWSERS_PATH = join(root, '.playwright-browsers');

export default defineConfig({
  testDir: '.',
  outputDir: join(root, 'test-results'),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  globalSetup: './global-setup.ts',
  use: { trace: 'off', screenshot: 'off' },
  webServer: {
    command: 'node tests/e2e/start-worker.mjs',
    cwd: root,
    url: 'http://127.0.0.1:8790/health',
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
