import { createHash } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run against the production build (vite preview). No backend is needed for step 1.
// The port is E2E_PORT, else one derived from this checkout's path: two checkouts tested at once on one machine (CI
// runs of two branches) each get their own preview server, and never reuse the other's build.
const PORT =
  Number(process.env.E2E_PORT) || 20000 + (createHash('sha1').update(process.cwd()).digest().readUInt16BE(0) % 20000);
const URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: URL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run preview -- --strictPort --port ${PORT}`,
    url: URL,
    reuseExistingServer: true,
    // the loopback QR path is what the tests check; patient-lan.spec.ts tests the network page server itself
    env: { VAXGUIDE_PATIENT_LAN: 'off' },
    timeout: 60_000,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
