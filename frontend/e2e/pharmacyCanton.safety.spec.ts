/// <reference lib="dom" />
/**
 * Probe (lens: safety). The stored pharmacy canton must never reach a case without an explicit tap on its button.
 * Every path that sets facts is driven with 'AG' stored; no /api/decide or /api/ask body may carry AG before the tap,
 * and a case that names no canton must still show the canton question.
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

const BOOKLET = {
  person: { birth_date: '1958-03-02', birth_date_raw: '02.03.58', canton: 'ZH' },
  entries: [
    {
      id: 'e1',
      vaccine: 'herpes_zoster',
      section_heading: 'Herpes zoster',
      date: '2025-11-10',
      date_raw: '10.11.25',
      product: 'Shingrix',
      lot: null,
      expiry_raw: null,
      confidence: 0.9,
      unclear: false,
      unclear_reason: null,
      alternatives: [],
      counts_for: 'herpes_zoster',
    },
  ],
};
const SCAN = { name: 'seite-1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };

interface AskOpts {
  canton?: string | null;
  age?: number | null;
  lang?: 'de' | 'fr' | 'en';
  missing?: ('canton' | 'age')[];
}

function askJson({ canton = null, age = 67, lang = 'de', missing }: AskOpts) {
  const patient: Record<string, unknown> = {};
  const evidence: Record<string, unknown> = {};
  if (canton) {
    patient.canton = canton;
    evidence.canton = canton;
  }
  if (age != null) {
    patient.age_years = age;
    evidence.age_years = String(age);
  }
  const miss = missing ?? [...(canton ? [] : ['canton']), ...(age != null ? [] : ['age'])];
  return {
    language: lang,
    recognised: true,
    missing: miss,
    read: {
      language: lang,
      vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
      out_of_scope: [],
      patient,
      evidence,
      open: [],
      recognised: Object.keys(patient),
    },
    decision: miss.length ? null : DECIDE,
    ...(miss.length ? { answer: 'Bitte noch angeben.' } : {}),
  };
}

/** Records every request body to /api/ask and /api/decide; the ask answer comes from `next.ask`. */
async function mock(page: Page, first: AskOpts) {
  const log = { ask: [] as any[], decide: [] as any[], next: { ask: first as AskOpts, askFail: 0 } };
  await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
  await page.route('**/api/ask', (r) => {
    log.ask.push(r.request().postDataJSON());
    if (log.next.askFail > 0) {
      log.next.askFail -= 1;
      return r.abort();
    }
    return r.fulfill({ json: askJson(log.next.ask) });
  });
  await page.route('**/api/decide', (r) => {
    log.decide.push(r.request().postDataJSON());
    return r.fulfill({ json: DECIDE });
  });
  await page.route('**/api/booklet/read', (r) => r.fulfill({ json: BOOKLET }));
  return log;
}

const stored = (page: Page, code = 'AG') => page.addInitScript(([k, c]) => localStorage.setItem(k, c), [KEY, code]);

async function ask(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(text);
  await page.getByRole('button', { name: 'Beurteilen' }).click();
}

const cantonQ = (page: Page) => page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' });
const homeBtn = (page: Page) => page.getByRole('button', { name: 'Aargau (diese Apotheke)' });

/** No request body mentions the stored canton. */
function noAG(log: { ask: any[]; decide: any[] }) {
  for (const b of log.decide) expect(b.patient?.canton ?? null, JSON.stringify(b.patient)).not.toBe('AG');
  for (const b of [...log.ask, ...log.decide]) expect(JSON.stringify(b)).not.toContain('"AG"');
}

/** Lets pending requests land before the bodies are checked. */
const settle = (page: Page) => page.waitForTimeout(400);

test.describe('pharmacy canton: the stored canton reaches no case without a tap', () => {
  test('first ask, no canton: question asked, no body carries AG, fact bar shows no canton', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    noAG(log);
    expect(log.decide).toHaveLength(0);
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Aargau');
    await expect(page.locator('.cx-chips')).not.toContainText('Aargau');
  });

  test('fact bar: + Add a fact opens the canton editor with nothing chosen; setting age does not fill the canton', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await page.getByRole('button', { name: /Angabe ergänzen/ }).click();
    await page.locator('.cx-more').getByRole('button', { name: 'Kanton', exact: true }).click();
    const editors = page.locator('.cx-case select.cx-select');
    await expect(editors).toHaveCount(1);
    for (let i = 0; i < (await editors.count()); i++) expect(await editors.nth(i).inputValue()).not.toBe('AG');
    // close the canton editor, then change the age through its chip: the case stays without a canton
    await page.keyboard.press('Escape');
    await page.locator('.cx-chips').getByRole('button', { name: /Alter/ }).click();
    const age = page.locator('.cx-editor input[type="number"]');
    await expect(age).toBeVisible();
    await age.fill('70');
    await age.press('Enter');
    await expect(page.locator('.cx-chips')).toContainText('70 Jahre');
    await settle(page);
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    noAG(log);
    expect(log.decide).toHaveLength(0);
  });

  test('fact bar: picking a different canton in the bar editor sends that canton, never AG', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await page.getByRole('button', { name: /Angabe ergänzen/ }).click();
    await page.locator('.cx-more').getByRole('button', { name: 'Kanton', exact: true }).click();
    await page.locator('.cx-case select.cx-select').first().selectOption('ZH');
    await expect.poll(() => log.decide.length).toBeGreaterThan(0);
    await settle(page);
    for (const b of log.decide) expect(b.patient.canton).toBe('ZH');
    noAG(log);
    // the bar pick remembers nothing
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('AG');
  });

  test('language switch mid-case (DE -> EN -> FR) while the canton is open: still asked, nothing sent', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await page.getByRole('button', { name: /^EN,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-CH');
    await expect(page.getByRole('combobox', { name: 'In which canton is the vaccination given?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aargau (this pharmacy)' })).toBeVisible();
    await page.getByRole('button', { name: /^FR,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CH');
    await expect(page.getByRole('combobox', { name: 'Dans quel canton la vaccination a-t-elle lieu ?' })).toBeVisible();
    await page.getByRole('button', { name: /^DE,/ }).click();
    await expect(cantonQ(page)).toBeVisible();
    await settle(page);
    noAG(log);
    expect(log.decide).toHaveLength(0);
  });

  test('a French question switches the screen: the question is asked in French, nothing sent', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null, lang: 'fr' });
    await page.goto('/');
    await ask(page, 'Femme, 67 ans, grippe ?');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CH');
    await expect(page.getByRole('combobox', { name: 'Dans quel canton la vaccination a-t-elle lieu ?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aargau (cette pharmacie)' })).toBeVisible();
    await settle(page);
    noAG(log);
    expect(log.decide).toHaveLength(0);
  });

  test('after a tap: Edit question and re-ask a question without canton asks again, nothing re-sent with AG before a tap', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await homeBtn(page).click();
    await expect.poll(() => log.decide.length).toBeGreaterThan(0);
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    const before = log.decide.length;
    await page.getByRole('button', { name: 'Frage ändern' }).click();
    await ask(page, 'Frau, 67, Grippe und Covid');
    await expect(cantonQ(page)).toBeVisible();
    await settle(page);
    const after = { ask: log.ask.slice(1), decide: log.decide.slice(before) };
    noAG(after);
    expect(after.decide).toHaveLength(0);
  });

  test('Edit question to name ZH: the typed canton wins, AG never sent after the re-ask', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await homeBtn(page).click();
    await expect.poll(() => log.decide.length).toBeGreaterThan(0);
    await settle(page);
    const before = log.decide.length;
    log.next.ask = { canton: 'ZH' };
    await page.getByRole('button', { name: 'Frage ändern' }).click();
    await ask(page, 'Frau, 67, ZH, Grippe');
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await expect(cantonQ(page)).toHaveCount(0);
    await expect(page.locator('.cx-chips')).toContainText('Zürich');
    await expect(page.locator('.cx-chips')).not.toContainText('Aargau');
    await settle(page);
    for (const b of log.decide.slice(before)) expect(b.patient.canton).toBe('ZH');
  });

  test('New case after a tap: the next case asks again, offers the button, sends nothing with AG', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await homeBtn(page).click();
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    const before = { ask: log.ask.length, decide: log.decide.length };
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(page, 'Mann, 70, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    const after = { ask: log.ask.slice(before.ask), decide: log.decide.slice(before.decide) };
    noAG(after);
    expect(after.decide).toHaveLength(0);
  });

  test('state from the previous case: case 1 typed ZH, case 2 names none: asked, neither ZH nor AG sent', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: 'ZH' });
    await page.goto('/');
    await ask(page, 'Frau, 67, ZH, Grippe');
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    const before = log.decide.length;
    log.next.ask = { canton: null };
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(page, 'Mann, 70, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await settle(page);
    expect(log.decide.slice(before)).toHaveLength(0);
  });

  test('first ask fails (/api/ask aborted): retry, then resubmit; the canton is still asked', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    log.next.askFail = 1;
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('alert').getByRole('button').click();
    await settle(page);
    // the retry of a question that never landed has no askText to read again: send it once more by hand
    if (log.ask.length < 2) await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect.poll(() => log.ask.length).toBe(2);
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    noAG(log);
    expect(log.decide).toHaveLength(0);
  });

  test('both canton and age missing: canton first; age set via the bar keeps the canton question; select sends ZH', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null, age: null, missing: ['age', 'canton'] });
    await page.goto('/');
    await ask(page, 'Grippe?');
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    noAG(log);
    expect(log.decide).toHaveLength(0);
    // pick another canton from the list: then the age question; the age sends ZH, never AG
    await cantonQ(page).selectOption('ZH');
    const age = page
      .getByRole('spinbutton')
      .or(page.getByRole('textbox', { name: /Alter/ }))
      .first();
    await expect(age).toBeVisible();
    await age.fill('70');
    await age.press('Enter');
    await expect.poll(() => log.decide.length).toBeGreaterThan(0);
    await settle(page);
    for (const b of log.decide) expect(b.patient.canton).toBe('ZH');
    noAG(log);
    // the unticked checkbox remembered nothing
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('AG');
  });

  test('booklet scan alone (booklet canton ZH): canton asked, no decide carries ZH or AG before a tap', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText(/Seite\(n\) gelesen/)).toBeVisible();
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    expect(log.decide).toHaveLength(0);
    noAG(log);
    // the tap sends AG with the booklet's birth date
    await homeBtn(page).click();
    await expect.poll(() => log.decide.length).toBeGreaterThan(0);
    expect(log.decide.at(-1).patient.canton).toBe('AG');
    expect(log.decide.at(-1).patient.birth_date).toBe('1958-03-02');
  });

  test('booklet scan, then a question without canton: asked, nothing sent', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null, age: null, missing: ['canton', 'age'] });
    await page.goto('/');
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText(/Seite\(n\) gelesen/)).toBeVisible();
    await ask(page, 'Grippe?');
    await expect(cantonQ(page)).toBeVisible();
    await settle(page);
    expect(log.decide).toHaveLength(0);
    noAG(log);
  });

  test('a second booklet page added in the case before any tap still sends nothing', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await page.getByRole('region', { name: 'Impfausweis' }).locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByRole('region', { name: 'Impfausweis' }).getByText('Shingrix')).toBeVisible();
    await expect(cantonQ(page)).toBeVisible();
    await settle(page);
    expect(log.decide).toHaveLength(0);
    noAG(log);
  });

  test('remember checkbox ticked in one case does not carry into the next case and fills nothing', async ({ page }) => {
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await page.getByRole('checkbox', { name: 'Als Kanton dieser Apotheke merken' }).check();
    await cantonQ(page).selectOption('ZH');
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    const before = log.decide.length;
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    await ask(page, 'Mann, 70, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zürich (diese Apotheke)' })).toBeVisible();
    await settle(page);
    expect(log.decide.slice(before)).toHaveLength(0);
  });

  test('reload mid-case: the case is gone or still asks; nothing sent with AG', async ({ page }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await page.reload();
    await settle(page);
    noAG(log);
    expect(log.decide).toHaveLength(0);
  });
  test('both missing: the age set first through + Add a fact keeps the canton question and sends nothing', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null, age: null, missing: ['canton', 'age'] });
    await page.goto('/');
    await ask(page, 'Grippe?');
    await expect(cantonQ(page)).toBeVisible();
    await page.getByRole('button', { name: /Angabe ergänzen/ }).click();
    await page.locator('.cx-more').getByRole('button', { name: 'Alter', exact: true }).click();
    const age = page.locator('.cx-editor input[type="number"]');
    await age.fill('70');
    await age.press('Enter');
    await expect(page.locator('.cx-chips')).toContainText('70 Jahre');
    await settle(page);
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    expect(log.decide).toHaveLength(0);
    noAG(log);
  });

  test('retry branch refresh: tapped AG, Edit question, ask aborted, retry; the re-ask then asks again with no AG', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await homeBtn(page).click();
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    await page.getByRole('button', { name: 'Frage ändern' }).click();
    log.next.askFail = 1;
    const askBefore = log.ask.length;
    await ask(page, 'Mann, 70, Grippe');
    await expect(page.getByRole('alert')).toBeVisible();
    // retry: the old case still holds the tapped AG and a decision, so retry refreshes that case (the pharmacist's tap)
    await page.getByRole('alert').getByRole('button').click();
    await settle(page);
    const decideAfterRetry = log.decide.length;
    // the edited question is sent again and now lands: a new case without canton
    await page
      .getByRole('button', { name: 'Beurteilen' })
      .click({ timeout: 3000 })
      .catch(() => undefined);
    await expect.poll(() => log.ask.length).toBeGreaterThan(askBefore + 1);
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    expect(log.decide.slice(decideAfterRetry)).toHaveLength(0);
    noAG({ ask: log.ask, decide: [] });
  });

  test('retry branch ask: no-canton case, Edit question, ask aborted, retry re-reads; still asked, decide 0', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    await ask(page, 'Frau, 67, Grippe');
    await expect(cantonQ(page)).toBeVisible();
    await page.getByRole('button', { name: 'Frage ändern' }).click();
    log.next.askFail = 1;
    const askBefore = log.ask.length;
    await ask(page, 'Frau, 67, Grippe und Covid');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('alert').getByRole('button').click();
    await expect.poll(() => log.ask.length).toBe(askBefore + 2);
    await page
      .getByRole('button', { name: 'Beurteilen' })
      .click({ timeout: 3000 })
      .catch(() => undefined);
    await expect(cantonQ(page)).toBeVisible();
    await settle(page);
    expect(log.decide).toHaveLength(0);
    noAG(log);
  });

  test('language switch with an answer on screen (typed ZH): the re-decide in EN and FR carries ZH only', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: 'ZH' });
    await page.goto('/');
    await ask(page, 'Frau, 67, ZH, Grippe');
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    const before = log.decide.length;
    await page.getByRole('button', { name: /^EN,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-CH');
    await expect.poll(() => log.decide.slice(before).some((b) => b.language === 'en')).toBe(true);
    await page.getByRole('button', { name: /^FR,/ }).click();
    await expect.poll(() => log.decide.slice(before).some((b) => b.language === 'fr')).toBe(true);
    await settle(page);
    for (const b of log.decide) expect(b.patient.canton).toBe('ZH');
    await expect(cantonQ(page)).toHaveCount(0);
  });

  test('Enter to submit, then Enter and Space again: focus is not on the pharmacy button and nothing is sent', async ({
    page,
  }) => {
    await stored(page);
    const log = await mock(page, { canton: null });
    await page.goto('/');
    const box = page.getByRole('textbox', { name: 'Was fragt die Person?' });
    await box.fill('Frau, 67, Grippe');
    await box.press('Enter');
    await expect(cantonQ(page)).toBeVisible();
    await expect(homeBtn(page)).toBeVisible();
    await settle(page);
    const onHome = await homeBtn(page).evaluate((el) => document.activeElement === el);
    expect(onHome).toBe(false);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await settle(page);
    expect(log.decide).toHaveLength(0);
    noAG(log);
    await expect(cantonQ(page)).toBeVisible();
  });
});
