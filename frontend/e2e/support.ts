/// <reference lib="dom" />
/**
 * Shared helpers for the end-to-end specs (app.spec.ts, step3.spec.ts, live.spec.ts): repo fixtures, i18n lookups
 * from the shipped locale files, test images and page helpers. Every visible text is looked up in src/i18n/locales.
 */
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { expect, type Locator, type Page, type Route } from '@playwright/test';


// ---------------------------------------------------------------------------------------------------------------
// Fixtures from the repo
// ---------------------------------------------------------------------------------------------------------------

export const readJson = <T = any>(relative: string): T => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8')) as T;

export interface ExampleCitation {
  doc_id: string;
  title: string;
  version: string;
  page: number | null;
  section?: string | null;
  quote: string;
  url?: string;
}
export interface ExampleVerdict {
  value: string;
  citations: ExampleCitation[];
}
export interface ExampleVaccine {
  vaccine: string;
  label?: string;
  status?: string;
  recommended: ExampleVerdict;
  pharmacy: ExampleVerdict;
  coverage: { today: ExampleVerdict; from_2027_01_01: ExampleVerdict };
  calculation: { step: string; value: string }[];
}
export interface ExampleDecision {
  question: { field: string; text: string; options: { value: string; label: string }[] } | null;
  vaccines: ExampleVaccine[];
}

export const DECIDE = readJson<ExampleDecision>('../../contracts/examples/decide.success.json');
export const ERROR = readJson('../../contracts/examples/error.json');
export const RECORDING = readJson<ExampleDecision>('../src/features/replay/recordings/zh-1971-flu-zoster.de.decision.json');

/** /api/meta has no example file in contracts/; this is the smallest body the contract allows. */
export const META = {
  today: '2026-12-05',
  languages: ['de', 'fr', 'en'],
  sources: [
    ...new Map(
      DECIDE.vaccines
        .flatMap((v) => [v.recommended, v.pharmacy, v.coverage.today, v.coverage.from_2027_01_01])
        .flatMap((verdict) => verdict.citations)
        .map((c) => [c.doc_id, c] as const),
    ).values(),
  ],
};

// ---------------------------------------------------------------------------------------------------------------
// i18n lookups (same JSON the app ships)
// ---------------------------------------------------------------------------------------------------------------

export type Locale = 'de-CH' | 'fr-CH' | 'en-CH';
export type Messages = { [key: string]: string | Messages };
export const LOCALES: Locale[] = ['de-CH', 'fr-CH', 'en-CH'];
export const MESSAGES: Record<Locale, Messages> = {
  'de-CH': readJson('../src/i18n/locales/de-CH.json'),
  'fr-CH': readJson('../src/i18n/locales/fr-CH.json'),
  'en-CH': readJson('../src/i18n/locales/en-CH.json'),
};

export function lookup(locale: Locale, key: string): string | undefined {
  let node: string | Messages | undefined = MESSAGES[locale];
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Translate like i18next: nested keys, `{{var}}` interpolation, `_one/_other` plurals. */
export function tr(locale: Locale, key: string, vars: Record<string, string | number> = {}): string {
  let text = lookup(locale, key);
  if (text === undefined && typeof vars.count === 'number') {
    text = lookup(locale, `${key}_${new Intl.PluralRules(locale).select(vars.count)}`) ?? lookup(locale, `${key}_other`);
  }
  if (text === undefined) throw new Error(`Missing i18n key ${locale}:${key} (the e2e test expects the UI to show it)`);
  return text.replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => String(vars[name] ?? ''));
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A label or group name that starts with the translated text (required markers and tags may follow). */
export const startsRe = (text: string) => new RegExp(`^${escapeRe(text)}`);
export const labelRe = (locale: Locale, key: string, vars?: Record<string, string | number>) => startsRe(tr(locale, key, vars));

/** A date as the app shows it (lib/date.ts formatIsoDate): short "05.12.2026" or long "5. Dezember 2026". */
export function formatDate(locale: Locale, iso: string, style: 'short' | 'long' = 'short'): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const options: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }
      : { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' };
  return new Intl.DateTimeFormat(locale, options).format(new Date(Date.UTC(y, m - 1, d)));
}
export const longDate = (locale: Locale, iso: string) => formatDate(locale, iso, 'long');

export const LANGUAGE_BUTTON: Record<Locale, string> = { 'de-CH': 'DE, Deutsch', 'fr-CH': 'FR, Français', 'en-CH': 'EN, English' };
export const ESSENTIAL = ['pregnancy', 'immunodeficiency', 'immunosuppressive_treatment', 'severe_vaccine_reaction', 'allergies'];

// ---------------------------------------------------------------------------------------------------------------
// Test images: 1x1 PNGs built here (no files in the repo)
// ---------------------------------------------------------------------------------------------------------------

export const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
export function png(r: number, g: number, b: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0); // width
  header.writeUInt32BE(1, 4); // height
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, r, g, b]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
export const RED = png(200, 30, 30);
export const BLUE = png(30, 30, 200);
export const image = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer });

// ---------------------------------------------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------------------------------------------

export interface ApiLog {
  decide: Record<string, any>[];
}

export const apiPath = (route: Route) => new URL(route.request().url()).pathname;

/** Answer /api/** with the contract examples and record every /api/decide body. */
export async function mockApi(page: Page, opts: { decideDelayMs?: number } = {}): Promise<ApiLog> {
  const log: ApiLog = { decide: [] };
  await page.route('**/api/**', async (route) => {
    switch (apiPath(route)) {
      case '/api/meta':
        return route.fulfill({ json: META });
      case '/api/decide':
        log.decide.push(route.request().postDataJSON() as Record<string, any>);
        if (opts.decideDelayMs) await new Promise((r) => setTimeout(r, opts.decideDelayMs));
        return route.fulfill({ json: DECIDE }).catch(() => undefined); // the page may be gone by then
      case '/api/booklet/read':
        return route.fulfill({ status: 503, json: ERROR });
      default:
        return route.fulfill({ status: 404, json: ERROR });
    }
  });
  return log;
}

/** The backend is down: every /api/** request is refused at the network level. */
export async function noBackend(page: Page) {
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
}

// ---------------------------------------------------------------------------------------------------------------
// Recorded engine answers (src/features/results/fixtures/recorded, see its README for provenance)
// ---------------------------------------------------------------------------------------------------------------

export interface RecordedCitation {
  doc_id: string;
  title: string;
  version: string;
  page: number | null;
  section?: string | null;
  quote: string;
  url?: string;
}
export interface RecordedVerdict {
  value: string;
  rule_id: string;
  reason: string;
  citations: RecordedCitation[];
}
export interface RecordedVaccine {
  vaccine: string;
  label?: string;
  status: string;
  recommended: RecordedVerdict;
  pharmacy: RecordedVerdict;
  coverage: { today: RecordedVerdict; from_2027_01_01: RecordedVerdict };
  next_due?: string | null;
  calculation: { step: string; value: string; rule_id?: string | null }[];
  conflicts?: { winner: RecordedCitation; loser: RecordedCitation; precedence_rule: string }[];
}
export interface RecordedDecision {
  decision_id: string;
  today: string;
  language: 'de' | 'fr' | 'en';
  rules_version: string;
  question?: { field: string; text: string; options?: { value: string; label: string }[] } | null;
  vaccines: RecordedVaccine[];
}

/** A file from the recorded folder, parsed. A fresh copy each time, so a test may change it. */
export const recorded = <T = RecordedDecision>(file: string): T =>
  readJson<T>(`../src/features/results/fixtures/recorded/${file}`);

/** How the fake engine answers one /api/decide request. `hang` never answers. */
export type DecideReply = { status?: number; json?: unknown; body?: string; delayMs?: number } | 'hang';

/**
 * Answers /api/meta with the recorded engine meta, /api/decide with `reply(body, index)` and records every
 * /api/decide body. The booklet reader is unavailable.
 */
export async function routeEngine(
  page: Page,
  reply: (body: Record<string, any>, index: number) => DecideReply,
): Promise<ApiLog> {
  const log: ApiLog = { decide: [] };
  const meta = recorded<unknown>('meta.json');
  await page.route('**/api/**', async (route) => {
    switch (apiPath(route)) {
      case '/api/meta':
        return route.fulfill({ json: meta });
      case '/api/decide': {
        const body = route.request().postDataJSON() as Record<string, any>;
        log.decide.push(body);
        const r = reply(body, log.decide.length - 1);
        if (r === 'hang') return; // never answered: the page times out or cancels
        if (r.delayMs) await new Promise((resolve) => setTimeout(resolve, r.delayMs));
        const response =
          r.body !== undefined
            ? { status: r.status ?? 200, contentType: 'application/json', body: r.body }
            : { status: r.status ?? 200, json: r.json };
        return route.fulfill(response).catch(() => undefined); // the page may have moved on
      }
      case '/api/booklet/read':
        return route.fulfill({ status: 503, json: ERROR });
      default:
        return route.fulfill({ status: 404, json: ERROR });
    }
  });
  return log;
}

/** The results area of the assessment page. */
export const resultsArea = (page: Page) => page.locator('#assessment-results');

/** Opens a vaccine row (the button in its heading) and waits until it is expanded. */
export async function expandRow(card: Locator) {
  const toggle = card.getByRole('heading', { level: 3 }).first().getByRole('button');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Ticks one of the "Requested vaccines" boxes in section 3. */
export async function pickVaccine(page: Page, locale: Locale, id: string) {
  const box = group(step(page, 3), tr(locale, 'patient.vaccines.legend')).getByRole('checkbox', {
    name: tr(locale, `vaccines.${id}`),
    exact: true,
  });
  await box.check();
  await expect(box).toBeChecked();
}

export const h1 = (page: Page, locale: Locale, key: string) => page.getByRole('heading', { level: 1, name: tr(locale, key) });
export const step = (page: Page, n: number) => page.locator(`#assessment-step-${n}`);

export function nav(page: Page, locale: Locale): Locator {
  return page.getByRole('navigation', { name: tr(locale, 'nav.label') });
}

/**
 * Opens the app and goes to the five-section form ("Ausführliche Anamnese"). The app lands on the Impfberatung
 * (Bora's DECISION on #55, 5 Dec 13:08), so form tests navigate there explicitly, in German, the opening language.
 */
export async function openForm(page: Page) {
  await page.goto('/');
  await goTo(page, 'de-CH', 'assessment');
  await expect(h1(page, 'de-CH', 'assessment.title')).toBeVisible();
}

export async function goTo(page: Page, locale: Locale, view: 'counter' | 'assessment' | 'sources' | 'about') {
  await nav(page, locale).getByRole('button', { name: tr(locale, `nav.${view}`), exact: true }).click();
}

export async function switchLanguage(page: Page, locale: Locale) {
  await page.getByRole('button', { name: LANGUAGE_BUTTON[locale] }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

/** A fieldset (choice group or yes/no/unknown question) by its legend. */
export const group = (scope: Page | Locator, legend: string) => scope.getByRole('group', { name: startsRe(legend) });

/** Picks an option of a choice group by clicking its visible label (the native radio is visually hidden). */
export async function choose(scope: Page | Locator, legend: string, option: string) {
  const fieldset = group(scope, legend);
  await fieldset.getByText(option, { exact: true }).click();
  await expect(fieldset.getByRole('radio', { name: option, exact: true })).toBeChecked();
}

export const cantonInput = (page: Page, locale: Locale) => page.getByRole('combobox', { name: labelRe(locale, 'patient.canton.label') });
export const birthDate = (page: Page, locale: Locale) => page.getByLabel(labelRe(locale, 'patient.birthDate.label'));
export const age = (page: Page, locale: Locale) => page.getByLabel(labelRe(locale, 'patient.ageYears.label'));

/** The canton field shows the localized name followed by the code, e.g. "Zürich (ZH)". */
export const cantonValue = (locale: Locale, code: string) => `${tr(locale, `cantons.${code}`)} (${code})`;

export async function pickCanton(page: Page, locale: Locale, code: string) {
  const input = cantonInput(page, locale);
  await input.fill(code);
  await page.getByRole('option', { name: new RegExp(`${code}$`) }).first().click();
  await expect(input).toHaveValue(cantonValue(locale, code));
}

export async function historyMode(page: Page, locale: Locale, mode: 'upload' | 'manual' | 'unavailable') {
  await choose(step(page, 1), tr(locale, 'history.modeLegend'), tr(locale, `history.modes.${mode}`));
}

export async function completeness(page: Page, locale: Locale, status: 'complete' | 'partial' | 'none_documented' | 'unknown') {
  await choose(step(page, 1), tr(locale, 'history.completenessLegend'), tr(locale, `history.completeness.${status}`));
}

export async function answer(page: Page, locale: Locale, id: string, value: 'yes' | 'no' | 'unknown') {
  await choose(step(page, 4), tr(locale, `safety.q.${id}`), tr(locale, `safety.answer.${value}`));
}

export async function answerEssential(page: Page, locale: Locale, value: 'no' | 'unknown') {
  for (const id of ESSENTIAL) await answer(page, locale, id, value);
}

/** Everything the review section requires, with honest "unknown" answers. */
export async function fillMinimal(page: Page, locale: Locale, opts: { canton?: string; birth?: string; ageYears?: string } = {}) {
  await historyMode(page, locale, 'unavailable');
  await completeness(page, locale, 'unknown');
  await pickCanton(page, locale, opts.canton ?? 'ZH');
  if (opts.ageYears) await age(page, locale).fill(opts.ageYears);
  else await birthDate(page, locale).fill(opts.birth ?? '1971-03-14');
  await answerEssential(page, locale, 'unknown');
}

export const submitButton = (page: Page, locale: Locale) =>
  page.getByRole('button', { name: tr(locale, 'review.submit'), exact: true });

export async function submit(page: Page, locale: Locale) {
  await submitButton(page, locale).click();
}

/** Loads a synthetic demonstration booklet (explicit action, as the pharmacist would). */
export async function loadDemo(page: Page, locale: Locale, scenario: string) {
  const s1 = step(page, 1);
  await historyMode(page, locale, 'upload');
  const toggle = s1.getByRole('button', { name: tr(locale, 'extraction.demoShow') });
  if (await toggle.isVisible()) await toggle.click();
  await s1.getByLabel(labelRe(locale, 'extraction.scenarioLabel')).selectOption(scenario);
  await s1.getByRole('button', { name: tr(locale, 'extraction.useDemo') }).click();
  await expect(s1.getByText(tr(locale, 'extraction.demoDoneTitle'))).toBeVisible();
}

/** Adds a manual record through the inline editor in section 1. */
export async function addManualRecord(
  page: Page,
  locale: Locale,
  rec: { category: string; precision: 'exact' | 'month' | 'year' | 'unknown'; date?: string; name?: string; dose?: string },
) {
  const s1 = step(page, 1);
  await s1.getByRole('button', { name: tr(locale, 'records.add'), exact: true }).click();
  const editor = s1.getByRole('group', { name: tr(locale, 'records.editor.addTitle') });
  await editor.getByLabel(labelRe(locale, 'records.editor.category')).selectOption(rec.category);
  if (rec.name) await editor.getByLabel(labelRe(locale, 'records.editor.originalName')).fill(rec.name);
  if (rec.dose) await editor.getByLabel(labelRe(locale, 'records.editor.dose')).fill(rec.dose);
  await choose(editor, tr(locale, 'records.editor.precisionLegend'), tr(locale, `datePrecision.${rec.precision}`));
  if (rec.date !== undefined) await editor.getByLabel(labelRe(locale, 'records.editor.date')).fill(rec.date);
  await editor.getByRole('button', { name: tr(locale, 'records.editor.add'), exact: true }).click();
  await expect(editor).toHaveCount(0);
}

/** Uploads booklet pages through the "Choose images" button (file chooser, as a pharmacist would). */
export async function uploadImages(page: Page, locale: Locale, files: ReturnType<typeof image>[]) {
  const chooser = page.waitForEvent('filechooser');
  await step(page, 1).getByRole('button', { name: tr(locale, 'upload.choose') }).click();
  await (await chooser).setFiles(files);
}

/** The list of uploaded pages is named "Booklet pages (n)". */
export const pagesList = (page: Page, locale: Locale, count: number) =>
  step(page, 1).getByRole('list', { name: tr(locale, 'upload.pagesList', { count }) });

/** A row of a records table (section 1 manual or section 2 review) that contains the given text. */
export const recordRow = (page: Page, n: number, text: string) => step(page, n).getByRole('row').filter({ hasText: text });

/** Visible vaccine result cards (each is an <article> labelled by the vaccine name). */
export const resultCard = (page: Page, name: string) => page.getByRole('article', { name, exact: true });

export async function noHorizontalScroll(page: Page, where: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `horizontal scroll on ${where}`).toBeLessThanOrEqual(innerWidth);
}

export async function browserState(page: Page) {
  return page.evaluate(() => ({
    localKeys: Object.keys(window.localStorage),
    sessionLength: window.sessionStorage.length,
    search: window.location.search,
    hash: window.location.hash,
    cookie: document.cookie,
  }));
}

export async function clearAssessment(page: Page, locale: Locale) {
  await page.getByRole('button', { name: tr(locale, 'assessment.clear'), exact: true }).click();
  await page
    .getByRole('dialog', { name: tr(locale, 'assessment.clearDialog.title') })
    .getByRole('button', { name: tr(locale, 'assessment.clearDialog.confirm'), exact: true })
    .click();
  await expect(page.getByText(tr(locale, 'assessment.cleared'))).toBeVisible();
}
