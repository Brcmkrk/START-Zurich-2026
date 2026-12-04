import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../lib/fileHash';

describe('sha256Hex', () => {
  it('gives the same fingerprint for the same content under different names', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const a = new File([bytes], 'page-1.png', { type: 'image/png' });
    const b = new File([bytes], 'IMG_2044.png', { type: 'image/png' });
    expect(await sha256Hex(a)).toBe(await sha256Hex(b));
  });

  it('gives different fingerprints for different content', async () => {
    const a = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const b = new Blob([new Uint8Array([1, 2, 4])], { type: 'image/jpeg' });
    expect(await sha256Hex(a)).not.toBe(await sha256Hex(b));
  });

  it('matches the SHA-256 test vector when Web Crypto is available', async () => {
    const hash = await sha256Hex(new Blob(['abc']));
    if (!hash.startsWith('fp-')) {
      expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    } else {
      expect(hash).toMatch(/^fp-3-[0-9a-f]{8}$/);
    }
  });
});
