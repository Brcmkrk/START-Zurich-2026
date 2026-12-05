/**
 * Content fingerprint of an uploaded image, to spot the same page uploaded twice under different names.
 * SHA-256 via Web Crypto when available; otherwise size + FNV-1a over the bytes (a fingerprint, not a
 * cryptographic hash). Runs locally: the image never leaves the browser for this.
 */

async function readBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fnv1a(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buffer = await readBytes(blob);
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
  if (subtle) {
    try {
      return toHex(await subtle.digest('SHA-256', new Uint8Array(buffer)));
    } catch {
      // Some test environments expose an incomplete Web Crypto: fall through to the fingerprint.
    }
  }
  return `fp-${blob.size.toString(16)}-${fnv1a(new Uint8Array(buffer))}`;
}
