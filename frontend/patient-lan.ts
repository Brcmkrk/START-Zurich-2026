/**
 * The patient QR code has to open on the patient's phone. When the app runs on a laptop (npm run dev or preview), the
 * page's own origin is localhost, which no phone can reach. This plugin serves the static patient page, and nothing
 * else, on the laptop's address in the local network, and gives the app that address for the QR code.
 *
 * Only the files below are served: the page reads its content from the URL fragment, which the phone never sends to
 * a server, so this server receives no patient data. The decision engine and the app itself stay on loopback.
 */
import { createServer, type Server } from 'node:http';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv, type Plugin } from 'vite';

/** URL path -> file under public/ and its type. The page and the two icons its <head> links. */
const FILES: Record<string, [string, string]> = {
  '/p/index.html': ['p/index.html', 'text/html; charset=utf-8'],
  '/p/patient.js': ['p/patient.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
};

function isPrivateIPv4(a: string): boolean {
  const [x = -1, y = -1] = a.split('.').map(Number);
  return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168);
}

// VPN tunnels, container bridges and virtual machines are not the network the phone is on.
const VIRTUAL = /^(utun|tun|tap|ppp|ipsec|docker|br-|veth|virbr|vboxnet|vmnet|vnic|bridge|llw|awdl|anpi|zt|tailscale|wg)/i;

/** This machine's private IPv4 address in the local network (Wi-Fi or Ethernet), or null when it has none. */
export function lanAddress(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): string | null {
  const found: { name: string; address: string }[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (VIRTUAL.test(name)) continue;
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && isPrivateIPv4(a.address)) found.push({ name, address: a.address });
    }
  }
  // the built-in Wi-Fi or Ethernet first (macOS en0, Linux wlan0/eth0/enp…/wlp…), then the rest in system order
  const rank = (n: string) => (/^(en0|wlan0|wlp|eth0|enp|eno)/.test(n) ? 0 : 1);
  found.sort((p, q) => rank(p.name) - rank(q.name));
  return found[0]?.address ?? null;
}

/** Serves FILES from publicDir on host:port (port 0 picks a free one). Every other path, and every method but GET and HEAD, is refused. */
export function servePatientPage(publicDir: string, host: string, port: number): Promise<Server> {
  const server = createServer(async (req, res) => {
    const entry = FILES[new URL(req.url ?? '/', 'http://x').pathname];
    if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    try {
      const body = await readFile(path.join(publicDir, entry[0]));
      res.writeHead(200, {
        'Content-Type': entry[1],
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

/**
 * Vite plugin for `vite` and `vite preview`. Off when VITE_PATIENT_PAGE_URL names a host for the page, when
 * VAXGUIDE_PATIENT_LAN=off, under Vitest, and in builds. VAXGUIDE_PATIENT_LAN_HOST and VAXGUIDE_PATIENT_LAN_PORT
 * (default 5180, then the next nine) override the address and port.
 */
export function patientPageOnLan(): Plugin {
  let lan: Server | null = null;
  const close = () => {
    lan?.close();
    lan = null;
  };
  return {
    name: 'vaxguide-patient-page-lan',
    apply: 'serve',
    async config(config, { mode }) {
      const env = { ...loadEnv(mode, config.envDir ?? process.cwd(), ''), ...process.env };
      if (env.VITEST || env.VITE_PATIENT_PAGE_URL || env.VAXGUIDE_PATIENT_LAN === 'off' || lan) return undefined;
      const host = env.VAXGUIDE_PATIENT_LAN_HOST || lanAddress();
      if (!host) {
        console.warn('[vaxguide] no local network address: the patient QR code points to localhost and opens on no phone.');
        return undefined;
      }
      const publicDir = path.resolve(config.root ?? process.cwd(), 'public');
      const first = Number(env.VAXGUIDE_PATIENT_LAN_PORT) || 5180;
      for (let port = first; port < first + 10 && !lan; port++) {
        try {
          lan = await servePatientPage(publicDir, host, port);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
            console.warn(`[vaxguide] could not serve the patient page on ${host}: ${(e as Error).message}`);
            return undefined;
          }
        }
      }
      if (!lan) {
        console.warn(`[vaxguide] ports ${first}-${first + 9} on ${host} are busy: the patient QR code points to localhost.`);
        return undefined;
      }
      const { port } = lan.address() as { port: number };
      const url = `http://${host}:${port}/p/index.html`;
      console.info(`[vaxguide] patient QR code page for phones on this network: ${url}`);
      return { define: { 'import.meta.env.VITE_PATIENT_LAN_URL': JSON.stringify(url) } };
    },
    configureServer(server) {
      server.httpServer?.once('close', close);
    },
    configurePreviewServer(server) {
      server.httpServer.once('close', close);
    },
  };
}
