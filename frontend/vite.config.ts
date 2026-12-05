/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The decision engine (backend/) runs separately. In development and preview, /api is proxied to it. The default is
// the IPv4 loopback: on Windows "localhost" can resolve to ::1 first, where the engine does not listen.
// Override with VITE_API_PROXY_TARGET.
const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:8000';
const proxy = { '/api': { target: apiTarget, changeOrigin: true } };

// Tooling notice only (no patient data): a non-local proxy target sends every entry to another machine.
try {
  const host = new URL(apiTarget).hostname.toLowerCase();
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    console.warn(`[vaxguide] VITE_API_PROXY_TARGET points to ${host}, not this device: entries will leave the laptop.`);
  }
} catch {
  console.warn('[vaxguide] VITE_API_PROXY_TARGET is not a valid URL.');
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
  build: { sourcemap: false },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});
