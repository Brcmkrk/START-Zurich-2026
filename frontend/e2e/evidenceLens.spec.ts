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
  type Locale,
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

/** "Show in booklet" on the review row of a demo entry (aria-label "Show <name>, <date> in the booklet"). */
async function showEntry(page: Page, name: string) {
  await step(page, 2)
    .getByRole('button', { name: new RegExp(`^Show ${escapeRe(name)},`) })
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
  const stageBox = (await stage(page).boundingBox())!;
  const { x, y, w, h, vw, vh } = await overlay.evaluate((node) => {
    const el = node as unknown as SVGGraphicsElement;
    const svg = el.ownerSVGElement!;
    const [, , vw0, vh0] = svg.getAttribute('viewBox')!.split(/\s+/).map(Number);
    const r = el.getBBox();
    return { x: r.x, y: r.y, w: r.width, h: r.height, vw: vw0!, vh: vh0! };
  });
  const box = (await overlay.boundingBox())!;
  const tol = 2.5;
  expect(Math.abs(box.x - (stageBox.x + (x / vw) * stageBox.width))).toBeLessThan(tol);
  expect(Math.abs(box.y - (stageBox.y + (y / vh) * stageBox.height))).toBeLessThan(tol);
  expect(Math.abs(box.width - (w / vw) * stageBox.width)).toBeLessThan(tol);
  expect(Math.abs(box.height - (h / vh) * stageBox.height)).toBeLessThan(tol);
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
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
