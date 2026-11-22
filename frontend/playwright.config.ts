import { defineConfig } from '@playwright/test';

const suites = [
  { name: 'planner', port: 18765, files: { testIgnore: '**/groups.spec.ts' } },
  { name: 'groups', port: 18766, files: { testMatch: '**/groups.spec.ts' } },
];
const origin = (port: number) => `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  timeout: 60000,
  use: {
    channel: 'chromium',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
  },
  projects: suites.map(({ name, port, files }) => ({
    name,
    ...files,
    use: { baseURL: origin(port) },
  })),
  webServer: suites.map(({ port }) => ({
    command: `python3 ../tests/ui_server.py ${port}`,
    url: `${origin(port)}/api/state`,
    reuseExistingServer: false,
    timeout: 15000,
  })),
});
