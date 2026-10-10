import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  timeout: 60000,
  use: {
    channel: 'chromium',
    baseURL: 'http://127.0.0.1:18765',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'python3 ../tests/ui_server.py',
    url: 'http://127.0.0.1:18765/api/state',
    reuseExistingServer: false,
    timeout: 15000,
  },
});
