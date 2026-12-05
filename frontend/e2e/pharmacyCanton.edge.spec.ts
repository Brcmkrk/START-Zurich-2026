/// <reference lib="dom" />
/**
 * Edge cases for the pharmacy canton: storage that throws, stored values the engine does not list, slow or failing
 * /api/meta, two tabs, a double tap, the stored canton picked from the select, and a meta with no cantons.
 * Each test passes when the behaviour is safe and fails when the defect is present.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const DECIDE = JSON.parse(
  readFileSync(new URL('../../contracts/examples/decide.success.json', import.meta.url), 'utf8'),
);
const KEY = 'vaxguide.pharmacyCanton';
const CANTONS = [
  { code: 'AG', name: 'Aargau' },
  { code: 'ZH', name: 'Zürich' },
];
const meta = (cantons = CANTONS) => ({
  today: DECIDE.today,
  cantons,
  vaccines: DECIDE.vaccines.map((v: any) => ({ id: v.vaccine, label: { de: v.label, fr: v.label, en: v.label } })),
  conditions: [],
  languages: ['de', 'fr', 'en'],
  sources: [],
});

type MetaMode = { kind: 'ok'; cantons?: typeof CANTONS } | { kind: 'fail' } | { kind: 'held'; release: Promise<void> };

async function mock(page: Page | BrowserContext, metaMode: MetaMode = { kind: 'ok' }) {
  const decided: any[] = [];
  await page.route('**/api/meta', async (r) => {
    if (metaMode.kind === 'fail') return r.fulfill({ status: 500, json: { error: 'down' } });
    if (metaMode.kind === 'held') {
      await metaMode.release;
      return r.fulfill({ json: meta() });
    }
    return r.fulfill({ json: meta(metaMode.cantons) });
  });
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: 'de',
        recognised: true,
        missing: ['canton'],
        read: {
          language: 'de',
          vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
          out_of_scope: [],
          patient: { age_years: 67 },
          evidence: { age_years: '67' },
          open: [],
          recognised: ['age_years'],
        },
        decision: null,
        answer: 'Bitte noch angeben: Kanton.',
      },
    }),
  );
  await page.route('**/api/decide', (r) => {
    decided.push(r.request().postDataJSON());
    return r.fulfill({ json: DECIDE });
  });
  return decided;
}

async function ask(page: Page, text = 'Frau, 67, Grippe und Gürtelrose') {
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(text);
  await page.getByRole('button', { name: 'Beurteilen' }).click();
}

const cantonQuestion = (page: Page) => page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' });
const anyHomeButton = (page: Page) => page.getByRole('button', { name: /\((diese Apotheke)\)/ });
const homeButton = (page: Page, name: string) => page.getByRole('button', { name: `${name} (diese Apotheke)` });
const remember = (page: Page) => page.getByRole('checkbox', { name: 'Als Kanton dieser Apotheke merken' });
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const answer = (page: Page) => page.locator('.cx-answer').first();

test.describe('pharmacy canton edges', () => {
  test('getItem and setItem throw: the question asks, no button, a pick still decides with that canton', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Storage.prototype.getItem = () => {
        throw new DOMException('blocked', 'SecurityError');
      };
      Storage.prototype.setItem = () => {
        throw new DOMException('blocked', 'QuotaExceededError');
      };
    });
    const decided = await mock(page);
    await page.goto('/');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(anyHomeButton(page)).toHaveCount(0);
    expect(decided).toHaveLength(0);
    await remember(page).check();
    await cantonQuestion(page).selectOption('AG');
    await expect(answer(page)).toBeVisible();
    for (const b of decided) expect(b.patient.canton).toBe('AG');
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(page, 'Mann, 67, Grippe');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(anyHomeButton(page)).toHaveCount(0);
  });

  test('window.localStorage itself throws on access: the app still asks for the canton', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('blocked', 'SecurityError');
        },
      });
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const decided = await mock(page);
    await page.goto('/');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(anyHomeButton(page)).toHaveCount(0);
    await remember(page).check();
    await cantonQuestion(page).selectOption('ZH');
    await expect(answer(page)).toBeVisible();
    for (const b of decided) expect(b.patient.canton).toBe('ZH');
    expect(errors).toEqual([]);
  });

  for (const value of ['ag', ' AG', 'AG ', 'Aargau', '"AG"']) {
    test(`stored ${JSON.stringify(value)}: no button, the question still asks, nothing decided`, async ({ page }) => {
      await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, value] as const);
      const decided = await mock(page);
      await page.goto('/');
      await ask(page);
      await expect(cantonQuestion(page)).toBeVisible();
      await expect(page.locator('.cx-home')).toHaveCount(0);
      await page.waitForTimeout(300);
      expect(decided).toHaveLength(0);
    });
  }

  test('meta slow: no button with a wrong name before meta, the right name after, nothing decided before a tap', async ({
    page,
  }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'AG'), KEY);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const decided = await mock(page, { kind: 'held', release: held });
    await page.goto('/');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(anyHomeButton(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /AG/ })).toHaveCount(0);
    release();
    await expect(homeButton(page, 'Aargau')).toBeVisible();
    await page.waitForTimeout(300);
    expect(decided).toHaveLength(0);
    await expect(cantonQuestion(page)).toBeVisible();
    await homeButton(page, 'Aargau').click();
    await expect(answer(page)).toBeVisible();
    for (const b of decided) expect(b.patient.canton).toBe('AG');
  });

  test('meta slow: remember ticked before meta, then hidden when the button appears; a select pick does not overwrite the stored canton', async ({
    page,
  }) => {
    await page.addInitScript((k) => localStorage.getItem(k) ?? localStorage.setItem(k, 'AG'), KEY);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const decided = await mock(page, { kind: 'held', release: held });
    await page.goto('/');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await remember(page).check();
    release();
    await expect(homeButton(page, 'Aargau')).toBeVisible();
    await expect(remember(page)).toHaveCount(0);
    await cantonQuestion(page).selectOption('ZH');
    await expect(answer(page)).toBeVisible();
    for (const b of decided) expect(b.patient.canton).toBe('ZH');
    // the box the pharmacist could see was gone when the pick was made, so the pick must not be remembered
    expect(await stored(page)).toBe('AG');
  });

  test('meta fails: the question asks, no button, nothing decided', async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'AG'), KEY);
    const decided = await mock(page, { kind: 'fail' });
    await page.goto('/');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(page.locator('.cx-home')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await expect(page.locator('.cx-home')).toHaveCount(0);
    expect(decided).toHaveLength(0);
  });

  test('meta lists no cantons: the question asks, no button, nothing decided', async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'AG'), KEY);
    const decided = await mock(page, { kind: 'ok', cantons: [] });
    await page.goto('/');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(page.locator('.cx-home')).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(decided).toHaveLength(0);
  });

  test('two tabs: a canton remembered or forgotten in one tab is what the next case in the other tab offers', async ({
    context,
  }) => {
    const decided = await mock(context);
    const a = await context.newPage();
    const b = await context.newPage();
    await a.goto('/');
    await b.goto('/');
    await ask(b);
    await expect(cantonQuestion(b)).toBeVisible();
    await expect(anyHomeButton(b)).toHaveCount(0);

    await ask(a);
    await remember(a).check();
    await cantonQuestion(a).selectOption('ZH');
    await expect(answer(a)).toBeVisible();
    expect(await stored(a)).toBe('ZH');

    // tab B was already asking; a new case there reads the store again
    await b.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(b, 'Mann, 67, Grippe');
    await expect(homeButton(b, 'Zürich')).toBeVisible();
    // nothing in tab B was decided without a tap
    expect(decided.filter((d) => d.patient.canton === 'ZH')).toHaveLength(decided.length);
    const before = decided.length;

    // forget in A; B's next case must not offer it
    await a.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(a, 'Mann, 70, Grippe');
    await a.getByRole('button', { name: 'Kanton der Apotheke ändern' }).click();
    await b.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(b, 'Frau, 70, Grippe');
    await expect(cantonQuestion(b)).toBeVisible();
    await expect(anyHomeButton(b)).toHaveCount(0);
    expect(decided.length).toBe(before);
  });

  test('the button tapped twice quickly: every decide carries the stored canton and one answer shows', async ({
    page,
  }) => {
    await page.addInitScript((k) => localStorage.setItem(k, 'AG'), KEY);
    const decided = await mock(page);
    await page.goto('/');
    await ask(page);
    await homeButton(page, 'Aargau').dblclick();
    await expect(answer(page)).toBeVisible();
    await expect(cantonQuestion(page)).toHaveCount(0);
    expect(decided.length).toBeGreaterThan(0);
    for (const b of decided) expect(b.patient.canton).toBe('AG');
    await expect(page.locator('.cx-q[data-tone="open"] select')).toHaveCount(0);
  });

  test('the stored canton picked from the select: decides with it and the store is unchanged', async ({ page }) => {
    await page.addInitScript((k) => localStorage.getItem(k) ?? localStorage.setItem(k, 'AG'), KEY);
    const decided = await mock(page);
    await page.goto('/');
    await ask(page);
    await expect(homeButton(page, 'Aargau')).toBeVisible();
    await cantonQuestion(page).selectOption('AG');
    await expect(answer(page)).toBeVisible();
    for (const b of decided) expect(b.patient.canton).toBe('AG');
    expect(await stored(page)).toBe('AG');
    // a different canton from the select is used for this case only
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(page, 'Mann, 67, Grippe');
    await expect(homeButton(page, 'Aargau')).toBeVisible();
    const before = decided.length;
    await cantonQuestion(page).selectOption('ZH');
    await expect(answer(page)).toBeVisible();
    for (const b of decided.slice(before)) expect(b.patient.canton).toBe('ZH');
    expect(await stored(page)).toBe('AG');
  });
});
