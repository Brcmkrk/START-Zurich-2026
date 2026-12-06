/// <reference lib="dom" />
/**
 * The half of the photo an entry was read from, in the counter's evidence lens. The local reader gives no row box
 * (crop zero) but says which half of the landscape photo it cut and read each entry from (photo_half). A
 * contract-shaped reader answer stands in for the model. "Im Impfausweis anzeigen" on the counted dose outlines the
 * right half of the uploaded photo, tints the left, and says "Aus dieser Hälfte des Fotos gelesen"; the entry to check
 * in the rail shows its left half. Made-up entries only.
 */
import { expect, test, type Page } from '@playwright/test';
import { DECIDE, META, noHorizontalScroll, tr } from './support';

const L = 'de-CH' as const;
const ZERO = { x: 0, y: 0, w: 0, h: 0 };
const LEFT = { x: 0, y: 0, w: 0.52, h: 1 };
const RIGHT = { x: 0.48, y: 0, w: 0.52, h: 1 };
const BOOKLET = {
  person: { birth_date: null, birth_date_raw: null, canton: null },
  entries: [
    { id: 'e1', vaccine: 'herpes_zoster', section_heading: 'Herpes zoster', date: '2025-11-10', date_raw: '10.11.25',
      product: 'Shingrix', lot: null, expiry_raw: null, confidence: 0.95, unclear: false, unclear_reason: null,
      alternatives: [], counts_for: 'herpes_zoster', crop: ZERO, photo_half: RIGHT },
    { id: 'e2', vaccine: 'tbe', section_heading: 'FSME', date: '2019-06-14', date_raw: '14.6.19?', product: 'Encepur',
      lot: null, expiry_raw: null, confidence: 0.4, unclear: true, unclear_reason: 'another reading of the date is 11.6.19',
      alternatives: ['2019-06-11'], counts_for: 'tbe', crop: ZERO, photo_half: LEFT },
  ],
};

async function mockEngine(page: Page) {
  await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
  await page.route('**/api/booklet/read', (r) => r.fulfill({ json: BOOKLET }));
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: 'de',
        recognised: true,
        missing: [],
        read: {
          language: 'de',
          vaccines: DECIDE.vaccines.map((v) => v.vaccine),
          out_of_scope: [],
          patient: { canton: 'ZH', age_years: 55 },
          evidence: { age_years: 'bin 55', canton: 'Zürich' },
          open: [],
          recognised: ['age_years', 'canton'],
        },
        decision: DECIDE,
      },
    }),
  );
  await page.route('**/api/decide', (r) => r.fulfill({ json: { ...DECIDE, language: r.request().postDataJSON().language } }));
}

/** A landscape double page drawn in the browser (canvas), as PNG bytes: two pages, each with a few table rows. */
async function spread(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 1000;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f7f3e8';
    g.fillRect(0, 0, 1600, 1000);
    g.strokeStyle = '#8899aa';
    for (const x0 of [60, 860]) for (let y = 120; y < 900; y += 80) g.strokeRect(x0, y, 680, 80);
    g.fillStyle = '#1a2a6c';
    g.font = '36px serif';
    g.fillText('Encepur   14.6.19', 90, 260);
    g.fillText('Shingrix   10.11.25', 890, 260);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

const lensOf = (scope: Page | ReturnType<Page['locator']>) => scope.locator('[data-testid="counter-lens"]');

test('the lens outlines the half of the photo each entry was read from, and says it is a half', async ({ page }) => {
  await mockEngine(page);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toBeVisible();
  const photo = await spread(page);
  await page.locator('input[name="counter-scans"]').setInputFiles({ name: 'doppelseite.png', mimeType: 'image/png', buffer: photo });
  await expect(page.getByText(/^1 Seite\(n\) gelesen: 2 Einträge, davon 1 beurteilt\./)).toBeVisible();
  await page.getByRole('button', { name: 'Beurteilen' }).click();
  const panel = page.getByRole('region', { name: 'Impfausweis' });

  // the counted dose: the right half of the photo, outlined, the rest tinted, named as a half
  await panel.getByRole('button', { name: /^Im Impfausweis anzeigen: .*10\.11\.2025$/ }).click();
  const lens = lensOf(panel);
  await expect(lens).toHaveAttribute('data-location', 'half');
  await expect(lens).toContainText(`${tr(L, 'evidenceLens.precision.half')}. ${tr(L, 'evidenceLens.halfHint')}`);
  await expect(lens).not.toContainText(tr(L, 'evidenceLens.precision.record'));
  const rect = lens.locator('[data-testid="evidence-overlay"]');
  await expect(rect).toBeVisible();
  await expect(rect).toHaveAttribute('data-dim-outside', 'true');
  await expect(rect).toHaveAttribute('x', String(0.48 * 1600));
  await expect(rect).toHaveAttribute('width', String(0.52 * 1600));
  await expect(lens.locator('[data-testid="evidence-overlay-dim"]')).toHaveCount(1);
  // the outline sits over the right part of the picture on screen
  // measured again until the picture has its final size: the panel can still be laying out after the click
  await expect.poll(async () => {
    const img = await lens.locator('img').boundingBox();
    const box = await rect.boundingBox();
    return !!img && !!box && box.x > img.x + img.width * 0.4;
  }).toBe(true);
  await noHorizontalScroll(page, 'case view with a half shown');

  // the entry to check, in the rail: its left half
  const check = lensOf(page.locator('.cx-rail'));
  await expect(check).toHaveAttribute('data-location', 'half');
  await expect(check.locator('[data-testid="evidence-overlay"]')).toHaveAttribute('x', '0');
});
