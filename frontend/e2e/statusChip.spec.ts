/// <reference lib="dom" />
/**
 * The status chip says a doctor case, a postponement and an overdue date at first glance. `/api/ask` is answered
 * with real engine answers stored in e2e/fixtures/status-chip.json (backend/tests/test_status_chip_fixture.py
 * recomputes them from the engine, so they cannot drift), for three questions an independent check found green or
 * silent: a pregnant woman in Geneva (the canton allows the pharmacy, OKP needs a doctor's order), a patient with
 * 39 degrees fever, and a shingles dose 2 that has been due since 15.11.2026.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/status-chip.json', import.meta.url), 'utf8')) as Record<
  string,
  { question: string; response: any }
>;

async function ask(page: Page, key: string) {
  const { question, response } = FIX[key];
  const vaccines = response.decision.vaccines;
  await page.route('**/api/meta', (r) =>
    r.fulfill({
      json: {
        today: response.decision.today,
        cantons: [
          { code: 'GE', name: 'Genève' },
          { code: 'ZH', name: 'Zürich' },
          { code: 'AG', name: 'Aargau' },
        ],
        vaccines: vaccines.map((v: any) => ({ id: v.vaccine, label: { de: v.label, fr: v.label, en: v.label } })),
        conditions: [],
        languages: ['de', 'fr', 'en'],
        sources: [],
      },
    }),
  );
  await page.route('**/api/ask', (r) => r.fulfill({ json: response }));
  await page.route('**/api/decide', (r) => r.fulfill({ json: response.decision }));
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(question);
  await page.getByRole('button', { name: 'Beurteilen' }).click();
  await expect(page.locator('.cx-vx').first()).toBeVisible();
}

const chip = (page: Page, vaccine: string) => page.locator(`.cx-vx[data-vaccine="${vaccine}"] .cx-status`);

test('pregnancy in Geneva: due, but the chip is amber and names the doctor order OKP needs', async ({ page }) => {
  await ask(page, 'pregnant_ge');
  const c = chip(page, 'influenza');
  await expect(c).toHaveAttribute('data-tone', 'cond');
  await expect(c).toContainText('ärztliche Anordnung nötig für die OKP (Schwangerschaft)');
  // the canton's own rule is unchanged: the pharmacy cell still says the canton allows it
  await expect(page.locator('[data-key="influenza.pharmacy"]')).toHaveAttribute('data-tone', 'yes');
});

test('39 degrees fever: no green go anywhere in the TBE column, the chip says not today', async ({ page }) => {
  await ask(page, 'fever_zh');
  const c = chip(page, 'tbe');
  await expect(c).toHaveAttribute('data-tone', 'later');
  await expect(c).toContainText('heute nicht impfen');
  for (const row of ['recommended', 'pharmacy']) {
    await expect(page.locator(`[data-key="tbe.${row}"]`)).toHaveAttribute('data-tone', 'later');
  }
  await expect(page.locator('[data-key="tbe.pharmacy"] .cx-why')).toContainText('Heute nicht impfen');
});

test('shingles dose 2 overdue: the chip says since when', async ({ page }) => {
  await ask(page, 'zoster_catch_up');
  await expect(chip(page, 'herpes_zoster')).toContainText('fällig seit 15.11.2026');
});
