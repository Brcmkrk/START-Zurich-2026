import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lanAddress, servePatientPage } from '../patient-lan';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const ifc = (address: string, internal = false) => ({ address, internal, family: 'IPv4' as const, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null });

test.describe('patient page on the local network', () => {
  test('picks the Wi-Fi or Ethernet address, never loopback, a VPN tunnel or a container bridge', () => {
    expect(lanAddress({ lo0: [ifc('127.0.0.1', true)], utun4: [ifc('10.8.0.2')], bridge100: [ifc('192.168.64.1')], en0: [ifc('192.168.1.20')] })).toBe('192.168.1.20');
    expect(lanAddress({ docker0: [ifc('172.17.0.1')], wlan0: [ifc('10.0.0.7')] })).toBe('10.0.0.7');
    // a public address is not a home or event network; nothing private means no network page
    expect(lanAddress({ en0: [ifc('8.8.8.8')] })).toBeNull();
    expect(lanAddress({ lo0: [ifc('127.0.0.1', true)] })).toBeNull();
  });

  test('serves the page, its script and icons, and nothing else', async () => {
    const server = await servePatientPage(publicDir, '127.0.0.1', 0);
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    try {
      const page = await fetch(`${base}/p/index.html?l=de`);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect(await page.text()).toContain('<script');
      expect((await fetch(`${base}/p/patient.js`)).status).toBe(200);
      expect((await fetch(`${base}/icon.svg`)).status).toBe(200);
      for (const p of ['/', '/index.html', '/api/meta', '/p/', '/p/../../package.json', '/%2e%2e/package.json', '/src/main.tsx'])
        expect((await fetch(base + p)).status, p).toBe(404);
      expect((await fetch(`${base}/p/index.html`, { method: 'POST' })).status).toBe(404);
    } finally {
      server.close();
    }
  });
});
