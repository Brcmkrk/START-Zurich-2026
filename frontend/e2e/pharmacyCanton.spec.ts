/// <reference lib="dom" />
/**
 * The pharmacy's canton: set once on this device, offered as one tap in the canton question, never filled in on its
 * own. A case that names no canton still asks for it; a canton typed in the question skips the question; a new case
 * asks again and offers the stored canton again.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const DECIDE = JSON.parse(
  readFileSync(new URL('../../contracts/examples/decide.success.json', import.meta.url), 'utf8'),
);
const KEY = 'vaxguide.pharmacyCanton';
const META = {
  today: DECIDE.today,
  cantons: [
    { code: 'AG', name: 'Aargau' },
    { code: 'ZH', name: 'Zürich' },
  ],
  vaccines: DECIDE.vaccines.map((v: any) => ({ id: v.vaccine, label: { de: v.label, fr: v.label, en: v.label } })),
  conditions: [],
  languages: ['de', 'fr', 'en'],
  sources: [],
};

/** The engine's reading of a question: with `canton` the question named one, without it the canton is missing. */
async function mock(page: Page, canton: string | null) {
  const decided: any[] = [];
  await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: 'de',
        recognised: true,
        missing: canton ? [] : ['canton'],
        read: {
          language: 'de',
          vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
          out_of_scope: [],
          patient: canton ? { canton, age_years: 67 } : { age_years: 67 },
          evidence: canton ? { age_years: '67', canton } : { age_years: '67' },
          open: [],
          recognised: canton ? ['age_years', 'canton'] : ['age_years'],
        },
        decision: canton ? DECIDE : null,
        ...(canton ? {} : { answer: 'Bitte noch angeben: Kanton.' }),
      },
    }),
  );
  await page.route('**/api/decide', (r) => {
    decided.push(r.request().postDataJSON());
    return r.fulfill({ json: DECIDE });
  });
  return decided;
}

async function ask(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(text);
  await page.getByRole('button', { name: 'Beurteilen' }).click();
}

const cantonQuestion = (page: Page) => page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' });
const homeButton = (page: Page) => page.getByRole('button', { name: 'Aargau (diese Apotheke)' });

test.describe('pharmacy canton', () => {
  test('none stored: the question asks, no button; remembered once, a new case asks again and offers it', async ({
    page,
  }) => {
    const decided = await mock(page, null);
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe und Gürtelrose');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(homeButton(page)).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Als Kanton dieser Apotheke merken' }).check();
    await cantonQuestion(page).selectOption('AG');
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    expect(decided.at(-1).patient.canton).toBe('AG');
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('AG');

    // a new case clears the case's canton: the question comes again, with the stored canton as one tap
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(page, 'Mann, 67, Grippe');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(homeButton(page)).toBeVisible();
  });

  test('stored: one tap sets the canton for this case and the engine answers', async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'AG'), KEY);
    const decided = await mock(page, null);
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe und Gürtelrose');
    await expect(cantonQuestion(page)).toBeVisible();
    await homeButton(page).click();
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    expect(decided.at(-1).patient.canton).toBe('AG');
    await expect(cantonQuestion(page)).toHaveCount(0);
  });

  test('a canton typed in the question skips the question, stored canton or not', async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'AG'), KEY);
    const decided = await mock(page, 'ZH');
    await page.goto('/');
    await ask(page, 'Frau, 67, ZH, Grippe und Gürtelrose');
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await expect(cantonQuestion(page)).toHaveCount(0);
    await expect(homeButton(page)).toHaveCount(0);
    for (const body of decided) expect(body.patient.canton).toBe('ZH');
  });

  test('the change link forgets the stored canton and offers to remember another', async ({ page }) => {
    await page.addInitScript((k) => localStorage.getItem(k) ?? localStorage.setItem(k, 'AG'), KEY);
    await mock(page, null);
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await page.getByRole('button', { name: 'Kanton der Apotheke ändern' }).click();
    await expect(homeButton(page)).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Als Kanton dieser Apotheke merken' })).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  });

  test('a stored value the engine does not list shows no button', async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'XX'), KEY);
    await mock(page, null);
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(page.locator('.cx-home')).toHaveCount(0);
  });
});
