/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { patientPageOnLan } from './patient-lan';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function assertLoopbackUrl(value: string, name: string): void {
  let host: string;
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    throw new Error(`[vaxguide] ${name} is not a valid URL: "${value}".`);
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`[vaxguide] ${name} points to non-local host "${host}": refusing to start or build.`);
  }
}

export default defineConfig(({ mode }) => {
  // The decision engine (backend/) runs separately. In development and preview, /api is proxied to it. The default is
  // the IPv4 loopback: on Windows "localhost" can resolve to ::1 first, where the engine does not listen.
  // Override with VITE_API_PROXY_TARGET (loopback only).
  const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:8000';
  assertLoopbackUrl(apiTarget, 'VITE_API_PROXY_TARGET');

  const voiceDeskTarget = process.env.VITE_VOICE_DESK_PROXY_TARGET ?? 'http://127.0.0.1:8765';
  assertLoopbackUrl(voiceDeskTarget, 'VITE_VOICE_DESK_PROXY_TARGET');

  // Fail the build if VITE_API_BASE is set to an absolute URL that is not loopback.
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiBase = env.VITE_API_BASE ?? process.env.VITE_API_BASE;
  if (apiBase && /^[a-z][a-z0-9+.-]*:\/\//i.test(apiBase)) {
    assertLoopbackUrl(apiBase, 'VITE_API_BASE');
  }

  const proxy = {
    '/api': { target: apiTarget, changeOrigin: true },
    '/voice-desk': {
      target: voiceDeskTarget,
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/voice-desk/, ''),
    },
  };

  return {
    plugins: [react(), tailwindcss(), patientPageOnLan()],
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
  };
});
