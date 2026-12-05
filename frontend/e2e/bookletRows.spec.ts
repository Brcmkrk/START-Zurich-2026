/// <reference lib="dom" />
/**
 * Booklet rows on the Impfberatung that a careful reader does not ask about: a year written alone ("1981", counted
 * once the case can be assessed and the answers do not depend on the day) and a row struck out in the booklet
 * ("falsche Person eingetragen", listed apart, never sent unless the pharmacist counts it). /api/** is mocked with invented rows.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const DECIDE = JSON.parse(
  readFileSync(new URL('../../contracts/examples/decide.success.json', import.meta.url), 'utf8'),
);
const META = {
  today: DECIDE.today,
  cantons: [
    { code: 'ZH', name: 'Zürich' },
    { code: 'BE', name: 'Bern' },
  ],
  vaccines: [
    ...DECIDE.vaccines.map((v: any) => ({ id: v.vaccine, label: { de: v.label, fr: v.label, en: v.label } })),
    { id: 'dtp_booster', label: { de: 'Diphtherie-Tetanus', fr: 'Diphtérie-tétanos', en: 'Diphtheria-tetanus' } },
  ],
  conditions: [],
  languages: ['de', 'fr', 'en'],
  sources: [],
};
const SCAN = { name: 'seite-1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };
const PERSON = { birth_date: '1958-03-02', birth_date_raw: '02.03.58', canton: 'ZH' };
const CROSSED_REASON = "the row may be crossed out or entered by mistake ('falsch' is written next to it)";

const entry = (over: Record<string, unknown>) => ({
  id: 'e',
  vaccine: 'dtp_booster',
  section_heading: 'Tetanus',
  date: '1981-01-01',
  date_raw: '1981',
  product: 'Td-pur',
  lot: null,
  expiry_raw: null,
  confidence: 0.5,
  unclear: true,
  unclear_reason: 'only the year is written',
  alternatives: [],
  counts_for: 'dtp_booster',
  ...over,
});
const YEAR_DT = entry({ id: 'e1' });
const CROSSED_FLU = entry({
  id: 'e2',
  vaccine: 'influenza',
  counts_for: 'influenza',
  section_heading: 'Grippe',
  product: 'Vaxigrip Tetra',
  date: '2022-11-14',
  date_raw: '14.11.22',
  unclear_reason: CROSSED_REASON,
  note: 'falsche Person eingetragen',
});
const SURE_HZ = entry({
  id: 'e3',
  vaccine: 'herpes_zoster',
  counts_for: 'herpes_zoster',
  section_heading: 'Herpes zoster',
  product: 'Shingrix',
  date: '2023-09-18',
  date_raw: '18.9.23',
  confidence: 0.95,
  unclear: false,
  unclear_reason: null,
});

type Body = { language: string; patient: { canton?: string; history?: { vaccine: string; date: string }[] } };

/**
 * Mocks the API. `dependsOnDay` says, for a request, whether the herpes zoster answer moves (to "due later"): the
 * engine then answers differently for the last day of a year-only dose than for the first.
 */
async function mockApi(page: Page, booklet: unknown, dependsOnDay: (b: Body) => boolean = () => false) {
  const bodies: Body[] = [];
  await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
  await page.route('**/api/booklet/read', (r) => r.fulfill({ json: booklet }));
  await page.route('**/api/decide', (r) => {
    const body = r.request().postDataJSON() as Body;
    bodies.push(body);
    const d = structuredClone(DECIDE);
    d.language = body.language;
    // the engine quotes the last tetanus dose in its reason, as it writes dates in each language
    const dt = (body.patient.history ?? []).find((h) => h.vaccine === 'dtp_booster');
    if (dt) {
      const [y, m, day] = dt.date.split('-');
      const flu = d.vaccines.find((v: any) => v.vaccine === 'influenza');
      flu.recommended = {
        ...flu.recommended,
        reason: body.language === 'en' ? `Last dose ${dt.date}.` : `Letzte Dosis ${day}.${m}.${y}.`,
      };
    }
    if (dependsOnDay(body)) {
      const hz = d.vaccines.find((v: any) => v.vaccine === 'herpes_zoster');
      hz.recommended = { ...hz.recommended, value: 'due_later' };
    }
    return r.fulfill({ json: d });
  });
  return bodies;
}

const history = (b: Body | undefined) => (b?.patient.history ?? []).map((h) => `${h.vaccine} ${h.date}`);
const has = (bodies: Body[], dose: string) => bodies.some((b) => history(b).includes(dose));

async function scanAndStart(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toBeVisible();
  await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
  await expect(page.getByText(/1 Seite\(n\) gelesen/).first()).toBeVisible();
}

async function setCanton(page: Page, code: string) {
  await page
    .locator('.cx-chips')
    .getByRole('button', { name: /Kanton|Canton/ })
    .click();
  await page.locator('.cx-case select.cx-select').first().selectOption(code);
}

test.describe('booklet rows: a year written alone, a row struck out', () => {
  test('the year-only dose waits without blocking the canton, then counts as "1981 (nur Jahr)"; the struck row is never sent until counted', async ({
    page,
  }) => {
    const bodies = await mockApi(page, { person: PERSON, entries: [YEAR_DT, CROSSED_FLU, SURE_HZ] });
    await scanAndStart(page);
    const panel = page.getByRole('region', { name: /^(Impfausweis|Vaccination booklet)$/ });
    await expect(panel.getByText('1 Seite(n) gelesen: 3 Einträge, davon 1 beurteilt.')).toBeVisible();

    // the case starts without a canton: no decision yet, so the year-only entry waits quietly in the panel and
    // nothing is asked about either row; the canton question is asked, not held back by the booklet rows
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    const canton = page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' });
    await expect(canton).toBeVisible();
    await expect(
      panel.getByText('Nur das Jahr steht im Ausweis: wird geprüft, sobald der Fall beurteilt werden kann.'),
    ).toBeVisible();
    const waiting = panel.locator('[data-waiting="true"]');
    await expect(waiting).toHaveCount(1);
    await expect(waiting).toContainText('Td-pur');
    await expect(waiting).toContainText('1981 (nur Jahr)');
    await expect(waiting).toContainText('wartet');
    await expect(panel.getByText('Im Ausweis durchgestrichen, nicht gezählt:')).toBeVisible();
    const crossed = panel.locator('[data-crossed="true"]');
    await expect(crossed).toHaveCount(1);
    await expect(crossed).toContainText('Vaxigrip Tetra');
    await expect(crossed).toContainText('14.11.22');
    await expect(crossed).toContainText('Vermerk: falsche Person eingetragen');
    await expect(
      crossed.getByRole('button', { name: 'Im Impfausweis anzeigen: Vaxigrip Tetra · 14.11.22' }),
    ).toBeVisible();
    await expect(page.getByText('Im Impfausweis nachsehen')).toHaveCount(0);

    expect(bodies).toHaveLength(0);
    await canton.selectOption('ZH');

    // the engine is asked with 1 Jan and 31 Dec 1981; the answers agree, so the dose counts, sent with 1 Jan
    await expect.poll(() => history(bodies.at(-1))).toContain('dtp_booster 1981-01-01');
    expect(has(bodies, 'dtp_booster 1981-12-31')).toBe(true);
    expect(history(bodies.at(-1))).toEqual(['herpes_zoster 2023-09-18', 'dtp_booster 1981-01-01']);
    expect(bodies.at(-1)!.patient.history![1]).toEqual({
      vaccine: 'dtp_booster',
      date: '1981-01-01',
      product: 'Td-pur',
      source: 'booklet',
      confirmed: true,
    });
    // the struck-out row is never sent
    expect(bodies.some((b) => history(b).some((h) => h.startsWith('influenza')))).toBe(false);
    await expect(waiting).toHaveCount(0);
    const dt = panel.locator('li.cx-dose', { hasText: 'Td-pur' });
    await expect(dt).toContainText('1981 (nur Jahr)');
    await expect(dt).toContainText('gelesen');
    await expect(panel.getByText(/01\.01\.1981/)).toHaveCount(0);
    await expect(dt.getByRole('button', { name: /Im Impfausweis anzeigen: .*1981 \(nur Jahr\)/ })).toBeVisible();
    await expect(panel.getByText('1 Seite(n) gelesen: 3 Einträge, davon 2 beurteilt.')).toBeVisible();
    // the engine's own text names the year, never the day the dose is sent with
    await expect(page.locator('.cx-main')).toContainText('Letzte Dosis 1981 (nur Jahr).');
    await expect(page.locator('.cx-main')).not.toContainText('01.01.1981');
    await expect(page.getByText('Im Impfausweis nachsehen')).toHaveCount(0);

    // a language switch asks again with the same facts: the year-only check does not run again
    const probes = bodies.filter((b) => history(b).includes('dtp_booster 1981-12-31')).length;
    await page.getByRole('button', { name: /^EN,/ }).click();
    await expect(dt).toContainText('1981 (year only)');
    await expect.poll(() => bodies.at(-1)?.language).toBe('en');
    await expect(page.locator('.cx-main')).toContainText('Last dose 1981 (year only).');
    await expect(page.locator('.cx-main')).not.toContainText('1981-01-01');
    expect(bodies.filter((b) => history(b).includes('dtp_booster 1981-12-31')).length).toBe(probes);

    // the pharmacist counts the struck row anyway: a dose with its one exact date, confirmed
    await expect(page.getByText('Crossed out in the booklet, not counted:')).toBeVisible();
    await crossed.getByRole('button', { name: 'Count it anyway' }).click();
    await expect.poll(() => history(bodies.at(-1))).toContain('influenza 2022-11-14');
    await expect(crossed).toHaveCount(0);
    const flu = panel.locator('li.cx-dose', { hasText: 'Vaxigrip Tetra' });
    await expect(flu).toContainText('confirmed');
    await expect(flu).toContainText('Note: falsche Person eingetragen');
    // still one dT dose, still sent with 1 Jan
    expect(history(bodies.at(-1)).filter((h) => h.startsWith('dtp_booster'))).toEqual(['dtp_booster 1981-01-01']);

    // the pharmacist removes the year-only dose: a later change of facts never adds it back
    await dt.getByRole('button', { name: 'Remove' }).click();
    await expect.poll(() => history(bodies.at(-1)).some((h) => h.startsWith('dtp_booster'))).toBe(false);
    await setCanton(page, 'BE');
    await expect.poll(() => bodies.at(-1)?.patient.canton).toBe('BE');
    expect(history(bodies.at(-1)).some((h) => h.startsWith('dtp_booster'))).toBe(false);
    await expect(panel.getByText('Td-pur')).toHaveCount(0);

    // New case: nothing of this booklet stays
    await page.getByRole('button', { name: 'New case' }).click();
    await expect(page.getByText('Td-pur')).toHaveCount(0);
    await expect(page.getByText('Vaxigrip Tetra')).toHaveCount(0);
    await expect(page.getByText(/year only/)).toHaveCount(0);
  });

  test('a page scanned after the question: the receipt counts the year-only dose with the sure ones', async ({
    page,
  }) => {
    const bodies = await mockApi(page, { person: PERSON, entries: [SURE_HZ, YEAR_DT] });
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de',
          recognised: true,
          missing: [],
          read: {
            language: 'de',
            vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
            out_of_scope: [],
            patient: { canton: 'ZH', age_years: 67 },
            evidence: {},
            open: [],
            recognised: ['age_years', 'canton'],
          },
          decision: DECIDE,
        },
      }),
    );
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('Mann, 67, ZH, Grippe und Gürtelrose?');
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    // the question is answered first: the engine asks its next question before any page is read
    await expect(page.getByRole('heading', { name: /Immunschwäche/ })).toBeVisible();
    const panel = page.getByRole('region', { name: 'Impfausweis' });
    await panel.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect.poll(() => history(bodies.at(-1))).toEqual(['herpes_zoster 2023-09-18', 'dtp_booster 1981-01-01']);
    await expect(page.getByText('Impfausweis: 2 Impfungen ergänzt')).toBeVisible();
    await expect(panel.locator('li.cx-dose', { hasText: 'Td-pur' })).toContainText('1981 (nur Jahr)');
  });

  test('a year-only dose whose answers depend on the day is asked, names those answers, and follows the facts', async ({
    page,
  }) => {
    const yearHz = entry({
      id: 'e5',
      vaccine: 'herpes_zoster',
      counts_for: 'herpes_zoster',
      section_heading: 'Herpes zoster',
      product: 'Shingrix',
      date: '2025-01-01',
      date_raw: '2025',
    });
    // in Zürich the answer moves when the dose is dated 31 Dec 2025; in Bern it does not
    const bodies = await mockApi(
      page,
      { person: PERSON, entries: [yearHz] },
      (b) => b.patient.canton === 'ZH' && history(b).includes('herpes_zoster 2025-12-31'),
    );
    await scanAndStart(page);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' }).selectOption('ZH');

    const card = page.locator('.cx-check');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Im Impfausweis nachsehen');
    await expect(card).toContainText('Im Ausweis steht nur das Jahr 2025.');
    await expect(card).toContainText('Diese Antworten hängen vom Tag ab:');
    await expect(card.locator('.cx-check-depends li')).toHaveText([/Empfohlen\?/]);
    await expect(card).toContainText('Datum aus dem Ausweis oder von der Person eingeben, oder den Eintrag streichen.');
    // no day is offered as if it were written
    await expect(card.getByRole('button', { name: /01\.01\.2025/ })).toHaveCount(0);
    await expect(page.getByText(/^Vorläufig: 1 Eintrag/)).toBeVisible();
    await expect.poll(() => bodies.at(-1)?.patient.canton).toBe('ZH');
    expect(history(bodies.at(-1))).toEqual([]);

    // in Bern no answer depends on the day: the asked entry counts
    await setCanton(page, 'BE');
    await expect(card).toHaveCount(0);
    await expect.poll(() => history(bodies.at(-1))).toEqual(['herpes_zoster 2025-01-01']);
    const panel = page.getByRole('region', { name: /^(Impfausweis|Vaccination booklet)$/ });
    await expect(panel.locator('li.cx-dose', { hasText: 'Shingrix' })).toContainText('2025 (nur Jahr)');

    // back in Zürich it depends again: the counted dose leaves the history and is asked
    await setCanton(page, 'ZH');
    await expect(card).toBeVisible();
    await expect.poll(() => [bodies.at(-1)?.patient.canton, history(bodies.at(-1))]).toEqual(['ZH', []]);

    // the pharmacist types the date from the booklet or the patient
    await card.getByRole('button', { name: 'Datum eingeben' }).click();
    await card.getByLabel('Datum wie im Ausweis').fill('2025-03-04');
    await card.getByRole('button', { name: 'Übernehmen' }).click();
    await expect.poll(() => history(bodies.at(-1))).toEqual(['herpes_zoster 2025-03-04']);
    await expect(card).toHaveCount(0);
    const hz = panel.locator('li.cx-dose', { hasText: 'Shingrix' });
    await expect(hz).toContainText('04.03.2025');
    await expect(hz).toContainText('bestätigt');

    // a typed date is the pharmacist's: a later change of facts never adds the year-only dose back
    await setCanton(page, 'BE');
    await expect.poll(() => bodies.at(-1)?.patient.canton).toBe('BE');
    expect(history(bodies.at(-1))).toEqual(['herpes_zoster 2025-03-04']);
  });

  test('a year-only dose the pharmacist corrects to its day counts once, on that day, and the year check never adds it back', async ({
    page,
  }) => {
    const bodies = await mockApi(page, { person: PERSON, entries: [YEAR_DT, SURE_HZ] });
    await scanAndStart(page);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' }).selectOption('ZH');
    await expect.poll(() => history(bodies.at(-1))).toEqual(['herpes_zoster 2023-09-18', 'dtp_booster 1981-01-01']);
    const panel = page.getByRole('region', { name: /^(Impfausweis|Vaccination booklet)$/ });
    const dt = panel.locator('li.cx-dose', { hasText: 'Td-pur' });
    await expect(dt).toContainText('1981 (nur Jahr)');

    // the correction names the dose by its year, and offers no day the booklet does not show
    await dt.getByRole('button', { name: /1981 \(nur Jahr\) ändern/ }).click();
    const date = panel.getByLabel('Datum im Ausweis');
    await expect(date).toHaveValue('');
    await date.fill('1981-06-15');
    await panel.getByRole('button', { name: 'Übernehmen' }).click();
    await expect.poll(() => history(bodies.at(-1))).toEqual(['herpes_zoster 2023-09-18', 'dtp_booster 1981-06-15']);
    await expect(panel.locator('li.cx-dose', { hasText: 'Td-pur' })).toHaveCount(1);
    await expect(panel.getByText('1981 (nur Jahr)')).toHaveCount(0);

    // a later change of facts keeps the typed day and never adds the 1 January dose back
    await setCanton(page, 'BE');
    await expect.poll(() => bodies.at(-1)?.patient.canton).toBe('BE');
    expect(history(bodies.at(-1))).toEqual(['herpes_zoster 2023-09-18', 'dtp_booster 1981-06-15']);
  });

  test('a struck row counted with an unsure date goes to the check list; one without a vaccine cannot be counted', async ({
    page,
  }) => {
    const unsure = { ...CROSSED_FLU, date: '2022-11-14', alternatives: ['2022-11-11'] };
    const nameless = entry({
      id: 'e9',
      vaccine: null,
      counts_for: null,
      product: 'unleserlich',
      date_raw: '3.3.03',
      date: '2003-03-03',
      unclear_reason: CROSSED_REASON,
    });
    const bodies = await mockApi(page, { person: PERSON, entries: [unsure, nameless] });
    await scanAndStart(page);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' }).selectOption('ZH');
    await expect.poll(() => bodies.length).toBeGreaterThan(0);
    const panel = page.getByRole('region', { name: /^(Impfausweis|Vaccination booklet)$/ });
    const rows = panel.locator('[data-crossed="true"]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1).getByRole('button', { name: 'Trotzdem zählen' })).toHaveCount(0);
    await rows.nth(0).getByRole('button', { name: 'Trotzdem zählen' }).click();
    const card = page.locator('.cx-check');
    await expect(card).toContainText('Welches Datum steht im Ausweis?');
    await expect(card.getByRole('button', { name: '11.11.2022' })).toBeVisible();
    expect(bodies.some((b) => history(b).some((h) => h.startsWith('influenza')))).toBe(false);
    await card.getByRole('button', { name: '11.11.2022' }).click();
    await expect.poll(() => history(bodies.at(-1))).toEqual(['influenza 2022-11-11']);
  });
});
