/// <reference lib="dom" />
/**
 * Evidence lens (#80) end to end, on the labelled synthetic demo page (drawn in the browser, never fetched): an entry
 * opens its page with its region; field regions come from exact token matches; an entry with no location says so;
 * a date written twice shows both places for review; the pharmacist can mark a region by hand; overlays stay on
 * their region when the window, the zoom or the rotation change; a correction makes the last result stale; a
 * language switch keeps the state and "Clear assessment" drops it. No real booklet, no backend.
 *
 * Build first (playwright.config.ts serves the production build):   npm run build && npx playwright test
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  answerEssential,
  birthDate,
  browserState,
  clearAssessment,
  completeness,
  escapeRe,
  historyMode,
  mockApi,
  pickCanton,
  step,
  submit,
  switchLanguage,
  tr,
  uploadImages,
  type Locale,
  openForm,
} from './support';

const L: Locale = 'en-CH';
/**
 * The demo entries of the synthetic page (src/features/evidence-lens/fixtures/syntheticBooklet.ts, SYNTHETIC_SCENARIOS),
 * written out here because the e2e typecheck does not include the app's module graph.
 */
const SCENARIOS = {
  field: { original_vaccine_name: 'Boostrix Polio', dose_annotation: '1/2' },
  multiple: { original_vaccine_name: 'Encepur N', dose_annotation: '1/3' },
  record: { original_vaccine_name: 'Td-pur', dose_annotation: '2/2' },
  page: { original_vaccine_name: 'FSME-Immun CC', dose_annotation: '2/3' },
  missing: { original_vaccine_name: 'Revaxis', dose_annotation: '1/1' },
  manual: { original_vaccine_name: 'Ticovac', dose_annotation: '3/3' },
} as const;
const scenario = (situation: keyof typeof SCENARIOS) => SCENARIOS[situation];

async function loadLensDemo(page: Page) {
  const s2 = step(page, 2);
  await s2.getByRole('button', { name: tr(L, 'evidenceLens.demo.load') }).click();
  await expect(s2.getByText(tr(L, 'evidenceLens.demo.loaded', { page: 1 }))).toBeVisible();
}

/** "Show in booklet" on the review row of an entry (aria-label "Show in booklet: <name>, <date>"). */
async function showEntry(page: Page, name: string) {
  await step(page, 2)
    .getByRole('button', { name: new RegExp(`^${escapeRe(tr(L, 'evidenceLens.showInBooklet'))}: ${escapeRe(name)},`) })
    .click();
  return entryPanel(page, name);
}

const entryPanel = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${escapeRe(name)}`) });
const stage = (page: Page) => page.getByTestId('evidence-stage');
const overlays = (page: Page) => page.locator('[data-testid="evidence-overlay"]');
const fieldItem = (panel: Locator, field: string) => panel.getByRole('listitem').filter({ hasText: tr(L, `evidenceLens.field.${field}`) });

/**
 * Where an overlay should be on screen, from its own image-pixel attributes and the stage's rectangle (rotation 0):
 * the overlay and the image share one transform, so the overlay must sit on the same fraction of the stage.
 */
async function expectAligned(page: Page, overlay: Locator) {
  await overlay.scrollIntoViewIfNeeded();
  const stageBox = (await stage(page).boundingBox())!;
  const { x, y, w, h, vw, vh } = await overlay.evaluate((node) => {
    const el = node as unknown as SVGGraphicsElement;
    const svg = el.ownerSVGElement!;
    const [, , vw0, vh0] = svg.getAttribute('viewBox')!.split(/\s+/).map(Number);
    const r = el.getBBox();
    return { x: r.x, y: r.y, w: r.width, h: r.height, vw: vw0!, vh: vh0! };
  });
  const box = (await overlay.boundingBox())!;
  // The client box includes the 2px outline (non-scaling stroke) on each side: centres must match within a pixel,
  // sizes within the outline.
  const want = {
    cx: stageBox.x + ((x + w / 2) / vw) * stageBox.width,
    cy: stageBox.y + ((y + h / 2) / vh) * stageBox.height,
    w: (w / vw) * stageBox.width,
    h: (h / vh) * stageBox.height,
  };
  expect(Math.abs(box.x + box.width / 2 - want.cx)).toBeLessThan(1.5);
  expect(Math.abs(box.y + box.height / 2 - want.cy)).toBeLessThan(1.5);
  expect(Math.abs(box.width - want.w)).toBeLessThan(5);
  expect(Math.abs(box.height - want.h)).toBeLessThan(5);
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
  await openForm(page);
  await switchLanguage(page, L); // the app opens in German; these checks read the English strings
});

test('an entry with exact field evidence: the row, then the date, highlighted and aligned at every size', async ({ page }, info) => {
  await loadLensDemo(page);
  const s = scenario('field');
  const panel = await showEntry(page, s.original_vaccine_name!);
  await expect(panel.getByText(tr(L, 'evidenceLens.demo.badge')).first()).toBeVisible();
  await expect(overlays(page).first()).toBeVisible();

  await fieldItem(panel, 'administration_date').getByRole('button', { name: tr(L, 'evidenceLens.showInBooklet') }).click();
  await expect(fieldItem(panel, 'administration_date').getByText(tr(L, 'evidenceLens.precision.field'))).toBeVisible();
  const selected = overlays(page).last();
  await expect(selected).toBeVisible();
  await page.waitForTimeout(300); // the focus transition (none with reduced motion) settles
  await expectAligned(page, selected);

  if (info.project.name === 'desktop') {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.waitForTimeout(300);
    await expectAligned(page, selected);
    await page.getByRole('button', { name: tr(L, 'evidenceViewer.zoomIn') }).click();
    await page.waitForTimeout(300);
    await expectAligned(page, selected);
  }
});

test('page only, empty location and a date written twice are said as they are', async ({ page }) => {
  await loadLensDemo(page);
  const pageOnly = await showEntry(page, scenario('page').original_vaccine_name!);
  await expect(pageOnly.getByText(tr(L, 'evidenceLens.precision.page')).first()).toBeVisible();
  await expect(pageOnly.getByText(tr(L, 'evidenceLens.unusable.none_supplied'))).toBeVisible();

  const twice = await showEntry(page, scenario('multiple').original_vaccine_name!);
  await fieldItem(twice, 'administration_date').getByRole('button', { name: tr(L, 'evidenceLens.showInBooklet') }).click();
  await expect(fieldItem(twice, 'administration_date').getByText(tr(L, 'evidenceLens.precision.multiple'))).toBeVisible();
  // Both places are drawn as candidates (dashed); neither is chosen.
  await expect(page.getByText(tr(L, 'evidenceLens.candidate'), { exact: false }).first()).toBeAttached();
  expect(await overlays(page).count()).toBeGreaterThanOrEqual(2);
});

test('locate manually: drag a rectangle, confirm, and it is labelled as marked by the pharmacist', async ({ page }) => {
  await loadLensDemo(page);
  const panel = await showEntry(page, scenario('manual').original_vaccine_name!);
  await panel.getByRole('button', { name: tr(L, 'evidenceLens.locate') }).first().click();
  await expect(stage(page)).toBeInViewport();
  const box = (await stage(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.36, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: tr(L, 'evidenceViewer.locate.confirm') }).click();
  await expect(panel.getByText(tr(L, 'evidenceLens.precision.manual')).first()).toBeVisible();
  await expect(overlays(page).first()).toBeVisible();
  // A mark does not verify the entry.
  await expect(panel.getByText(tr(L, 'evidenceLens.manualHint'))).toBeVisible();
});

test('a correction makes the last result stale; language switch keeps the lens; clear drops it', async ({ page }) => {
  await historyMode(page, L, 'upload');
  await completeness(page, L, 'unknown');
  await loadLensDemo(page);
  await pickCanton(page, L, 'ZH');
  await birthDate(page, L).fill('1971-03-14');
  await answerEssential(page, L, 'unknown');
  await submit(page, L);
  await expect(page.locator('#assessment-results')).toBeVisible();

  const s = scenario('field');
  const panel = await showEntry(page, s.original_vaccine_name!);
  await fieldItem(panel, 'dose').getByRole('button', { name: tr(L, 'evidenceLens.showInBooklet') }).click();
  await fieldItem(panel, 'dose').getByRole('button', { name: tr(L, 'evidenceLens.correctValue') }).click();
  const dose = panel.getByLabel(new RegExp(`^${escapeRe(tr(L, 'records.editor.dose'))}`));
  await dose.fill('2/2');
  await panel.getByRole('button', { name: tr(L, 'records.editor.save') }).click();
  await expect(panel.getByText(tr(L, 'evidenceLens.staleNote'))).toBeVisible();
  await expect(page.getByText(tr(L, 'results.lifecycle.staleTitle'))).toBeVisible();
  await expect(fieldItem(panel, 'dose').getByText(tr(L, 'evidenceLens.review.corrected'))).toBeVisible();
  await expect(fieldItem(panel, 'dose').getByText(s.dose_annotation!, { exact: true })).toBeVisible();

  await switchLanguage(page, 'fr-CH');
  await expect(entryPanel(page, s.original_vaccine_name!).getByText(tr('fr-CH', 'evidenceLens.review.corrected')).first()).toBeVisible();
  await switchLanguage(page, L);

  const state = await browserState(page);
  expect(state.sessionLength).toBe(0);
  expect(state.search).toBe('');

  await clearAssessment(page, L);
  await expect(page.getByTestId('evidence-stage')).toHaveCount(0);
  await expect(step(page, 2).getByRole('button', { name: tr(L, 'evidenceLens.demo.load') })).toBeEnabled();
});

test('the lens passes an accessibility scan and needs no horizontal scrolling', async ({ page }) => {
  await loadLensDemo(page);
  await showEntry(page, scenario('field').original_vaccine_name!);
  const results = await new AxeBuilder({ page }).include('#assessment-step-2').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
});

// ---------------------------------------------------------------------------------------------------------------
// The real upload path: a photo file through the upload button and "Read booklet". The reader's answer is a recorded
// contract-shaped response (no model runs in CI), so this proves the path from the uploaded file to the box on that
// file. How well a real model places its boxes is measured separately (eval, #82), not claimed here.
// ---------------------------------------------------------------------------------------------------------------

/** A test photo drawn in the browser (canvas), returned as file bytes. */
async function drawnPhoto(page: Page, type: 'image/png' | 'image/jpeg'): Promise<Buffer> {
  const b64 = await page.evaluate(async (mime) => {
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
    g.fillText('Boostrix   12.3.18   1/2', 90, 230);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), mime, 0.9));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }, type);
  return Buffer.from(b64, 'base64');
}

/** Inserts an APP1 Exif block with the given orientation right after the JPEG's SOI marker (big-endian TIFF). */
function withExifOrientation(jpeg: Buffer, orientation: number): Buffer {
  const app1 = Buffer.from([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00,
    0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

/** Answers POST /api/booklet/read with one entry whose crop is the given row box (contract v0.5 shape, two reads). */
async function recordedReader(page: Page, crop: { x: number; y: number; w: number; h: number }) {
  await page.route('**/api/booklet/read', (route) =>
    route.fulfill({
      json: {
        booklet_id: 'upload',
        reads: 2,
        person: null,
        entries: [
          {
            id: 'e1',
            vaccine: 'dtp_booster',
            counts_for: 'dtp_booster',
            section_heading: 'Diphtherie, Tetanus, Pertussis',
            date: '2018-03-12',
            date_raw: '12.3.18',
            product: 'Boostrix',
            lot: null,
            expiry_raw: null,
            confidence: 0.95,
            unclear: false,
            unclear_reason: null,
            alternatives: [],
            note: null,
            crop,
          },
        ],
      },
    }),
  );
}

async function uploadAndRead(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await historyMode(page, L, 'upload');
  await uploadImages(page, L, [{ name, mimeType, buffer }]);
  await step(page, 1).getByRole('button', { name: tr(L, 'extraction.read'), exact: true }).click();
  await expect(step(page, 1).getByText(tr(L, 'extraction.doneTitle'))).toBeVisible({ timeout: 20_000 });
}

test('uploaded photo: the reader box is drawn on that photo, aligned, labelled as estimated', async ({ page }) => {
  const crop = { x: 0.06, y: 0.225, w: 0.88, h: 0.1 };
  await recordedReader(page, crop);
  const photo = await drawnPhoto(page, 'image/png');
  await uploadAndRead(page, 'seite-1.png', 'image/png', photo);

  const panel = await showEntry(page, 'Boostrix');
  await expect(panel.getByText(tr(L, 'evidenceLens.precision.record')).first()).toBeVisible();
  await expect(panel.getByText(tr(L, 'evidenceLens.origin.reader')).first()).toBeVisible();
  const overlay = overlays(page).first();
  await expect(overlay).toBeVisible();
  await page.waitForTimeout(300);
  await expectAligned(page, overlay);
  // The stage shows the uploaded photo (an in-memory object URL), not the synthetic demo page.
  await expect(stage(page).locator('img')).toHaveAttribute('src', /^blob:/);
  // Real reader output carries no demo badge: the only one is the demo loader's own.
  await expect(step(page, 2).getByText(tr(L, 'evidenceLens.demo.badge'), { exact: true })).toHaveCount(1);
});

test('uploaded photo with an EXIF rotation: page shown, no box, and the reason is said', async ({ page }) => {
  await recordedReader(page, { x: 0.06, y: 0.225, w: 0.88, h: 0.1 });
  const photo = withExifOrientation(await drawnPhoto(page, 'image/jpeg'), 6);
  await uploadAndRead(page, 'gedreht.jpg', 'image/jpeg', photo);

  const panel = await showEntry(page, 'Boostrix');
  await expect(panel.getByText(tr(L, 'evidenceLens.unusable.orientation_unknown'))).toBeVisible();
  await expect(stage(page).locator('img')).toBeVisible();
  await expect(overlays(page)).toHaveCount(0);
});
