/// <reference lib="dom" />
/**
 * The evidence lens in the counter's booklet step (#102). A booklet photo is read (a contract-shaped reader answer: no
 * model runs here), then: "Fotos ansehen" in step 1 shows the scan as the reader got it; in the case view "Im
 * Impfausweis anzeigen" opens the page of a counted dose (with the reader's row box), of the entry to check (no box,
 * and the reason) and of an unread entry; the pharmacist's mark; "Neuer Fall" drops the scans; axe; no sideways scroll.
 * How well a real reader places its boxes is measured in eval/ (#82), not claimed here. Made-up entries only.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DECIDE, META, noHorizontalScroll, tr } from './support';

const L = 'de-CH' as const;
const ROW = { x: 0.05, y: 0.225, w: 0.9, h: 0.1 };
const BOOKLET = {
  person: { birth_date: null, birth_date_raw: null, canton: null },
  entries: [
    { id: 'e1', vaccine: 'herpes_zoster', section_heading: 'Herpes zoster', date: '2025-11-10', date_raw: '10.11.25',
      product: 'Shingrix', lot: null, expiry_raw: null, confidence: 0.9, unclear: false, unclear_reason: null,
      alternatives: [], counts_for: 'herpes_zoster', crop: ROW },
    { id: 'e2', vaccine: 'tbe', section_heading: 'FSME', date: '2019-06-14', date_raw: '14.6.19?', product: 'Encepur',
      lot: null, expiry_raw: null, confidence: 0.4, unclear: true, unclear_reason: 'another reading of the date is 11.6.19',
      alternatives: ['2019-06-11'], counts_for: 'tbe', crop: { x: 0, y: 0, w: 0, h: 0 } },
    { id: 'e3', vaccine: null, section_heading: 'Andere', date: null, date_raw: '2001', product: 'Typhim', lot: null,
      expiry_raw: null, confidence: 0.5, unclear: true, unclear_reason: 'no day or month', alternatives: [],
      counts_for: null, crop: { x: 0, y: 0, w: 0, h: 0 } },
    { id: 'e4', vaccine: 'Priorix', section_heading: 'Masern', date: '2009-01-08', date_raw: '08.01.09', product: 'Priorix',
      lot: null, expiry_raw: null, confidence: 0.9, unclear: false, unclear_reason: null, alternatives: [],
      counts_for: 'other', crop: { x: 0, y: 0, w: 0, h: 0 } },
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

/** A test photo drawn in the browser (canvas), returned as file bytes. */
async function drawnPhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 800;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f7f3e8';
    g.fillRect(0, 0, 1200, 800);
    g.strokeStyle = '#8899aa';
    for (let y = 100; y < 800; y += 80) g.strokeRect(60, y, 1080, 80);
    g.fillStyle = '#1a2a6c';
    g.font = '40px monospace';
    g.fillText('Shingrix   10.11.25', 90, 230);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

async function noSevereA11y(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const severe = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    where,
  ).toEqual([]);
}

async function uploadScan(page: Page) {
  await mockEngine(page);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toBeVisible();
  const photo = await drawnPhoto(page);
  await page.locator('input[name="counter-scans"]').setInputFiles({ name: 'seite-1.png', mimeType: 'image/png', buffer: photo });
  await expect(page.getByText(/^1 Seite\(n\) gelesen: 4 Einträge, davon 1 beurteilt\./)).toBeVisible();
}

const lensOf = (scope: Page | ReturnType<Page['locator']>) => scope.locator('[data-testid="counter-lens"]');

test.describe('evidence lens in the counter booklet step', () => {
  test('step 1: "Fotos ansehen" shows the scan as read, before the question; no location line, no marking', async ({ page }) => {
    await uploadScan(page);
    const view = page.getByRole('button', { name: 'Fotos ansehen' });
    await expect(view).toHaveAttribute('aria-expanded', 'false');
    await view.click();
    await expect(view).toHaveAttribute('aria-expanded', 'true');
    const lens = lensOf(page);
    await expect(lens).toHaveAttribute('data-location', 'pages');
    await expect(lens.getByRole('heading')).toHaveText(`${tr(L, 'evidenceLens.title')}: Impfausweis`);
    await expect(lens.locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(lens.getByRole('button', { name: tr(L, 'evidenceLens.locate') })).toHaveCount(0);
    await noHorizontalScroll(page, 'step 1 with the photos open');
    await noSevereA11y(page, 'step 1 with the photos open');
    await lens.getByRole('button', { name: tr(L, 'evidenceLens.close') }).click();
    await expect(lens).toHaveCount(0);
  });

  test('while a photo is read, the reading card shows it with the seconds; it goes when the read is done', async ({ page }) => {
    await mockEngine(page);
    await page.route('**/api/booklet/read', async (r) => {
      await new Promise((ok) => setTimeout(ok, 2500));
      await r.fulfill({ json: BOOKLET });
    });
    await page.goto('/');
    const photo = await drawnPhoto(page);
    await page.locator('input[name="counter-scans"]').setInputFiles({ name: 'seite-1.png', mimeType: 'image/png', buffer: photo });
    const card = page.getByTestId('booklet-reading');
    await expect(card).toBeVisible();
    await expect(card.locator('.cx-reading-scan img')).toHaveAttribute('src', /^blob:/);
    await expect(card).toContainText(/seit \d+ s/);
    await noHorizontalScroll(page, 'reading card');
    await noSevereA11y(page, 'reading card');
    await expect(page.getByText(/^1 Seite\(n\) gelesen/)).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test('case view: each entry opens its page; the reader box is drawn when usable, otherwise the reason is said', async ({
    page,
  }) => {
    await uploadScan(page);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    const panel = page.getByRole('region', { name: 'Impfausweis' });
    await expect(panel.getByText('Shingrix')).toBeVisible();

    // the counted dose: the reader's row box on the uploaded photo, labelled as estimated and not checked
    await panel.getByRole('button', { name: /^Im Impfausweis anzeigen: .*10\.11\.2025$/ }).click();
    let lens = lensOf(panel);
    await expect(lens).toHaveAttribute('data-location', 'reader');
    await expect(lens.locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(lens.locator('[data-testid="evidence-overlay"]').first()).toBeVisible();
    await expect(lens.getByText(tr(L, 'evidenceLens.origin.reader'), { exact: false }).first()).toBeVisible();
    await noHorizontalScroll(page, 'case view with a dose shown in the booklet');
    await noSevereA11y(page, 'case view with a dose shown in the booklet');

    // the entry to check, in the rail: its page right by the choices, no box, and why
    const check = lensOf(page.locator('.cx-rail'));
    await expect(check).toHaveAttribute('data-location', 'none');
    await expect(check).toContainText(tr(L, 'evidenceLens.unusable.none_supplied'));
    await expect(check.locator('[data-testid="evidence-overlay"]')).toHaveCount(0);

    // the unread entry: its page, no box; the pharmacist marks where it is
    await panel.getByRole('button', { name: /^Im Impfausweis anzeigen: Typhim/ }).click();
    lens = lensOf(panel);
    await expect(lens).toHaveAttribute('data-location', 'none');
    await expect(lens).toContainText(tr(L, 'evidenceLens.unusable.none_supplied'));
    await lens.getByRole('button', { name: tr(L, 'evidenceLens.locate') }).click();
    const viewport = lens.getByTestId('evidence-viewport');
    await viewport.focus();
    await viewport.press('Enter');
    await viewport.press('Enter');
    await expect(lens).toHaveAttribute('data-location', 'manual');
    await expect(lens).toContainText(tr(L, 'evidenceLens.manualHint'));
    await expect(lens.getByRole('button', { name: tr(L, 'evidenceLens.removeMark') })).toBeVisible();
    await noHorizontalScroll(page, 'case view with a pharmacist mark');

    // a vaccine outside the eight: listed as read, not assessed, with its page in the lens
    const other = panel.locator('[data-other="true"]');
    await expect(other).toContainText('Priorix');
    await expect(other).toContainText('gelesen, nicht beurteilt');
    await other.getByRole('button', { name: /^Im Impfausweis anzeigen: Priorix · 08\.01\.2009$/ }).click();
    await expect(lensOf(panel)).toHaveAttribute('data-location', 'none');

    // a new case drops the scans and the lens with them
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toBeVisible();
    await expect(lensOf(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Fotos ansehen' })).toHaveCount(0);
  });
});
