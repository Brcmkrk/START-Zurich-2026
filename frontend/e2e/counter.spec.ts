/// <reference lib="dom" />
/**
 * End-to-end flows of the counter screen (the landing view). Runs against `vite preview` like app.spec.ts; `/api/**`
 * is answered from contracts/examples/decide.success.json, so no backend is needed and no pack text is added here.
 * Checks the pharmacist's path (question -> answers with sources -> the one open question -> changed answers), the
 * language switch, the source sheet, accessibility (axe, WCAG 2.2 AA) and that nothing scrolls sideways.
 */
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { atRest } from './settle';
import { expect, test, type Page } from '@playwright/test';

const readJson = <T = any>(relative: string): T =>
  JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8')) as T;
const DECIDE = readJson('../../contracts/examples/decide.success.json');
const QUESTION =
  'Guten Tag, ich bin 55 und wohne in Zürich. Kann ich heute die Grippe- und die Gürtelrose-Impfung haben?';

const META = {
  today: DECIDE.today,
  cantons: [{ code: 'ZH', name: 'Zürich' }],
  vaccines: DECIDE.vaccines.map((v: any) => ({
    id: v.vaccine,
    label: { de: v.label, fr: v.label, en: v.label },
  })),
  conditions: [],
  languages: ['de', 'fr', 'en'],
  sources: [],
};

/** After "none" for the open question: herpes zoster is no longer recommended, so every cell the question names flips. */
function decideAfterNone() {
  const d = structuredClone(DECIDE);
  d.question = null;
  const hz = d.vaccines.find((v: any) => v.vaccine === 'herpes_zoster');
  hz.recommended = { ...hz.recommended, value: 'not_recommended' };
  return d;
}

async function mockApi(
  page: Page,
  evidence: Record<string, unknown> = { age_years: 'bin 55', canton: 'Zürich' },
  /** The language the question was written in, as the engine reads it. */
  questionLang: 'de' | 'fr' | 'en' = 'de',
) {
  const decideBodies: any[] = [];
  await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: questionLang,
        recognised: true,
        missing: [],
        read: {
          language: questionLang,
          vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
          out_of_scope: [],
          patient: { canton: 'ZH', age_years: 55 },
          evidence,
          open: [],
          recognised: ['age_years', 'canton'],
        },
        decision: DECIDE,
      },
    }),
  );
  await page.route('**/api/decide', (r) => {
    const body = r.request().postDataJSON();
    decideBodies.push(body);
    const json = body.patient?.immunodeficiency === 'none' ? decideAfterNone() : { ...DECIDE, language: body.language };
    return r.fulfill({ json });
  });
  return decideBodies;
}

/** The app lands on the Impfberatung: step 1 the booklet, step 2 the question. */
async function openCounter(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toBeVisible();
}

async function askExample(page: Page, question = QUESTION) {
  await openCounter(page);
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(question);
  await page.getByRole('button', { name: 'Beurteilen' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
}

async function noSevereA11y(page: Page, where: string) {
  await atRest(page);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const severe = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    where,
  ).toEqual([]);
}

async function noHorizontalScroll(page: Page, where: string) {
  const moved = await page.evaluate(() => {
    window.scrollTo(400, window.scrollY);
    const x = window.scrollX;
    window.scrollTo(0, window.scrollY);
    return x;
  });
  expect(moved, `${where}: the page scrolls sideways`).toBe(0);
}

test.describe('counter screen', () => {
  test('a covered vaccine plus one outside the eight, age missing: the age input stays and the word is named', async ({ page }) => {
    await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de',
          recognised: true,
          missing: ['age'],
          read: {
            language: 'de',
            vaccines: ['influenza'],
            out_of_scope: [{ vaccine: 'mmr', words: 'Masern' }],
            patient: { canton: 'ZH' },
            evidence: { canton: 'ZH' },
            open: [],
            recognised: ['canton'],
          },
          decision: null,
          answer: 'Bitte noch angeben: Alter oder Geburtsdatum.',
        },
      }),
    );
    await openCounter(page);
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('Grippe und Masern, ZH');
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByText('Nicht im Umfang: Masern')).toBeVisible();
    await expect(page.locator('.cx-q input').first()).toBeVisible();
  });

  test('a vaccine outside the eight shows the engine answer, no object text and no all-known line', async ({ page }) => {
    const answer = 'Masern/Mumps/Röteln: gehört nicht zu den acht Impfungen dieses Werkzeugs, dazu gibt es hier keine Antwort.';
    await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de',
          recognised: true,
          missing: [],
          read: {
            language: 'de',
            vaccines: [],
            out_of_scope: [{ vaccine: 'mmr', words: 'Masernimpfung' }],
            patient: { canton: 'ZH', age_years: 30 },
            evidence: { age_years: '30-jährige', canton: 'Zürich' },
            open: [],
            recognised: ['age_years', 'canton'],
          },
          decision: null,
          answer,
        },
      }),
    );
    await openCounter(page);
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('Masernimpfung für eine 30-jährige Frau in Zürich?');
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByText(answer)).toBeVisible();
    await expect(page.getByText('[object Object]')).toHaveCount(0);
    await expect(page.getByText('Alles Nötige ist bekannt')).toHaveCount(0);
  });

  test('question in, every answer with its source, the read words editable in the sentence', async ({ page }) => {
    await mockApi(page);
    await askExample(page);

    // One answer per vaccine and question, each with a source button.
    for (const v of DECIDE.vaccines) {
      for (const row of ['recommended', 'pharmacy', 'coverage.today', 'coverage.from_2027_01_01']) {
        const cell = page.locator(`[data-key="${v.vaccine}.${row}"]`);
        await expect(cell).toBeVisible();
        await expect(cell.locator('.cx-cite').first()).toBeVisible();
      }
    }
    // The words the engine read are buttons inside the sentence; one opens its fact editor.
    await page.getByRole('button', { name: 'Zürich' }).first().click();
    await expect(page.getByRole('combobox')).toBeVisible();
    await page.keyboard.press('Escape');

    // The source sheet: a modal dialog with the quote, closed by Escape, focus back on the answer.
    const answer = page.locator(`[data-key="influenza.pharmacy"] .cx-answer`);
    await answer.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('blockquote').first()).not.toBeEmpty();
    // The engine's rule id is no part of the answer or the reason: it follows the sources, folded as a technical
    // reference that opens from the keyboard and shows the id verbatim with its label.
    const ruleId: string = DECIDE.vaccines.find((v: any) => v.vaccine === 'influenza').pharmacy.rule_id;
    await expect(dialog.locator('.cx-ev-answer')).not.toContainText(ruleId);
    await expect(dialog.locator('.cx-ev-reason')).not.toContainText(ruleId);
    const tech = dialog.locator('.cx-ev-cites ~ details.cx-tech');
    await expect(tech.getByText(ruleId, { exact: true })).toBeHidden();
    await tech.getByText('Technische Details', { exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(tech.getByText(ruleId, { exact: true })).toBeVisible();
    await expect(tech.getByText('Technische Referenz des Beurteilungsdienstes')).toBeVisible();
    // Measure the sheet as it rests, not halfway through its fade-in.
    await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    await noSevereA11y(page, 'source sheet');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(answer).toBeFocused();
  });

  test('the open question: preview, answer, the cells it names change and the receipt says so', async ({ page }) => {
    const bodies = await mockApi(page);
    await askExample(page);
    const q = page.getByRole('complementary');
    await expect(q.getByRole('heading', { level: 2 })).toContainText('Immunschwäche');

    // Each answer says how many answers it changes (computed with /api/decide per option).
    const none = q.getByRole('button', { name: /^Nein/ });
    await expect(none).toContainText(/ändert|ändert nichts/);
    await none.hover();
    await expect(page.locator('.cx-cell[data-ghost]').first()).toBeVisible();

    await none.click();
    await expect(page.locator('[data-key="herpes_zoster.recommended"]')).toHaveAttribute('data-tone', 'no');
    await expect(page.locator('[data-key="herpes_zoster.recommended"]')).toHaveAttribute('data-changed', 'true');
    await expect(page.getByRole('status')).toContainText('Immunschwäche');
    expect(bodies.some((b) => b.patient?.immunodeficiency === 'none' && b.patient?.canton === 'ZH')).toBe(true);
  });

  test('confirming the due date the engine already holds still decides the case again (F12)', async ({ page }) => {
    // the pregnancy week and the due date disagree: /api/ask asks for the confirmed due date, and the pharmacist
    // confirms the date the question already gave; that answer must reach the engine, not be dropped as "unchanged"
    const due = '2027-01-15';
    const asked = structuredClone(DECIDE);
    asked.question = { field: 'due_date', text: 'Schwangerschaftswoche und Geburtstermin stimmen nicht überein. Wie lautet der bestätigte Geburtstermin?', options: [], changes: ['rsv.recommended'] };
    const bodies: any[] = [];
    await page.route('**/api/meta', (r) => r.fulfill({ json: META }));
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
            patient: { canton: 'ZH', age_years: 29, pregnant: true, pregnancy_week: 33, due_date: due },
            evidence: {},
            open: [],
            recognised: ['age_years', 'canton', 'pregnant', 'due_date'],
          },
          decision: asked,
        },
      }),
    );
    await page.route('**/api/decide', (r) => {
      const body = r.request().postDataJSON();
      bodies.push(body);
      return r.fulfill({ json: { ...structuredClone(DECIDE), question: null, language: body.language } });
    });
    await askExample(page);
    const q = page.getByRole('complementary');
    await expect(q.getByRole('heading', { level: 2 })).toContainText('Geburtstermin');
    const before = bodies.length;
    await q.locator('input[type="date"]').fill(due);
    await q.getByRole('button', { name: 'Übernehmen' }).click();
    await expect.poll(() => bodies.slice(before).some((b) => b.patient?.due_date === due)).toBe(true);
    await expect(q.getByRole('heading', { level: 2 })).not.toContainText('Geburtstermin');
  });

  test('French: same answers, French words, no orphaned question mark', async ({ page }) => {
    await mockApi(page);
    await askExample(page);
    const before = await page
      .locator('.cx-cell[data-tone]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-tone')));
    await page.getByRole('button', { name: /^FR,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CH');
    await expect(page.getByText('Recommandé ?').first()).toBeAttached();
    const after = await page
      .locator('.cx-cell[data-tone]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-tone')));
    expect(after).toEqual(before);
  });

  test('accessibility and layout: compose and case, desktop and phone', async ({ page }) => {
    await mockApi(page);
    await openCounter(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Impfberatung' })).toBeAttached();
    await expect(page.getByRole('heading', { level: 2, name: 'Was fragt die Person?' })).toBeVisible();
    await noSevereA11y(page, 'compose');
    await noHorizontalScroll(page, 'compose');
    await askExample(page);
    await page.waitForTimeout(900); // the arrival wave has finished
    await noSevereA11y(page, 'case');
    await noHorizontalScroll(page, 'case');
  });

  test('evidence as a list (a drug name, a dose year) keeps the page and marks the words', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await mockApi(page, {
      age_years: 'bin 55',
      canton: 'Zürich',
      conditions: ['Methotrexat'],
      history: ['Tetanus 2013'],
    });
    await askExample(
      page,
      'Ich bin 55, wohne in Zürich, nehme Methotrexat, letzte Tetanus 2013. Grippe und Gürtelrose?',
    );
    await expect(page.getByRole('heading', { level: 1 }).getByRole('button', { name: 'Methotrexat' })).toBeVisible();
    await expect(page.locator('mark.cx-token--read', { hasText: 'Tetanus 2013' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Return sends the question, Shift+Return adds a line, an empty box sends nothing', async ({ page }) => {
    await mockApi(page);
    let asks = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/ask')) asks += 1;
    });
    await openCounter(page);
    const box = page.getByRole('textbox', { name: 'Was fragt die Person?' });
    await box.focus();
    await page.keyboard.press('Enter');
    expect(asks).toBe(0);
    await box.fill('Guten Tag, ich bin 55 und wohne in Zürich.');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('Kann ich heute die Grippe- und die Gürtelrose-Impfung haben?');
    await expect(box).toHaveValue(/Zürich\.\nKann ich/);
    expect(asks).toBe(0);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
    expect(asks).toBe(1);
  });

  test('the source sheet never covers the answer it explains, from tablet to projector', async ({ page }) => {
    test.skip(test.info().project.name === 'phone', 'tablet and desktop widths; the phone keeps the full-screen sheet');
    test.setTimeout(180_000);
    await mockApi(page);
    await askExample(page);
    for (const width of [800, 961, 1024, 1100, 1215, 1216, 1280, 1440, 1700]) {
      await page.setViewportSize({ width, height: 900 });
      // Both vaccine columns are fully visible: the answer grid never scrolls sideways.
      const grid = await page.locator('.cx-sheet-wrap').evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(grid, `${width} px: the answer grid scrolls sideways`).toBe(0);
      for (const key of DECIDE.vaccines.flatMap((v: any) => ['recommended', 'pharmacy', 'coverage.today', 'coverage.from_2027_01_01'].map((r) => `${v.vaccine}.${r}`))) {
        const answer = page.locator(`[data-key="${key}"] .cx-answer`);
        await answer.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
        const overlap = await page.evaluate((k) => {
          const c = document.querySelector(`[data-key="${k}"]`)!.getBoundingClientRect();
          const d = document.querySelector('dialog[open]')!.getBoundingClientRect();
          const x = Math.max(0, Math.min(c.right, d.right) - Math.max(c.left, d.left));
          const y = Math.max(0, Math.min(c.bottom, d.bottom) - Math.max(c.top, d.top));
          const inView = c.top >= 0 && c.bottom <= window.innerHeight && c.left >= 0 && c.right <= window.innerWidth;
          return { covered: x * y, inView, width: d.width };
        }, key);
        expect(overlap.covered, `${width} px, ${key}`).toBe(0);
        expect(overlap.inView, `${width} px, ${key} in view`).toBe(true);
        expect(overlap.width, `${width} px, ${key} sheet width`).toBeGreaterThanOrEqual(360);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(answer).toBeFocused();
        expect(await page.evaluate(() => getComputedStyle(document.body).paddingBottom)).toBe('0px');
      }
    }
  });

  test('a click that does not focus the answer (Safari, Firefox on macOS) docks the sheet as a focused click does', async ({ page }) => {
    test.skip(test.info().project.name === 'phone', 'tablet and desktop widths');
    await mockApi(page);
    await askExample(page);
    for (const width of [1024, 1216, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const v of DECIDE.vaccines as { vaccine: string }[]) {
        const key = `${v.vaccine}.recommended`;
        // Safari does not move focus to a button on a mouse click: the page's focus stays where it was.
        await page.locator(`[data-key="${key}"] .cx-answer`).evaluate((el: HTMLElement) => {
          (document.activeElement as HTMLElement | null)?.blur();
          el.click();
        });
        await expect(page.getByRole('dialog')).toBeVisible();
        const r = await page.evaluate((k) => {
          const c = document.querySelector(`[data-key="${k}"]`)!.getBoundingClientRect();
          const d = document.querySelector('dialog[open]')!.getBoundingClientRect();
          const x = Math.max(0, Math.min(c.right, d.right) - Math.max(c.left, d.left));
          const y = Math.max(0, Math.min(c.bottom, d.bottom) - Math.max(c.top, d.top));
          return { covered: x * y, dock: (document.querySelector('dialog[open]') as HTMLElement).dataset.dock };
        }, key);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
        // The same dock as a click that focuses the answer (Chromium, keyboard users).
        await page.locator(`[data-key="${key}"] .cx-answer`).click();
        const focused = await page.evaluate(() => (document.querySelector('dialog[open]') as HTMLElement).dataset.dock);
        expect(r.covered, `${width} px, ${key}`).toBe(0);
        expect(r.dock, `${width} px, ${key} dock`).toBe(focused);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
      }
    }
  });

  test('phone: the source sheet fills the screen', async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'phone layout only');
    await mockApi(page);
    await askExample(page);
    // Checked while the open question is still sliding in: nothing may stick out sideways even then.
    const wide = await page.evaluate(() => {
      const cw = document.documentElement.clientWidth;
      return Array.from(document.querySelectorAll('body *')).filter((e) => e.getBoundingClientRect().right > cw + 0.5 && getComputedStyle(e).position !== 'fixed').slice(0, 8).map((e) => `${e.tagName}.${(e.className || '').toString().slice(0, 40)} r=${Math.round(e.getBoundingClientRect().right)}`);
    });
    expect(wide, 'elements wider than the phone').toEqual([]);
    await page.locator('[data-key="herpes_zoster.pharmacy"] .cx-answer').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const box = await dialog.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { left: r.left, right: r.right, width: window.innerWidth, dbg: JSON.stringify({ r: [r.left, r.right], iw: window.innerWidth, cw: document.documentElement.clientWidth, w: cs.width, maxw: cs.maxWidth, room: el.style.getPropertyValue("--sheet-room"), m: cs.margin, dock: (el as HTMLElement).dataset.dock }) };
    });
    expect(box.left, box.dbg).toBe(0);
    // The phone's page was never widened: the layout viewport is still the screen width.
    expect(await page.evaluate(() => window.innerWidth - document.documentElement.clientWidth), box.dbg).toBe(0);
    expect(box.right).toBe(box.width);
  });

  test('engine unreachable: says so and offers a retry', async ({ page }) => {
    await page.route('**/api/**', (r) => r.abort());
    await openCounter(page);
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('alert').getByRole('button')).toBeVisible();
  });

  test('the conditions question (one code per option, as the engine sends it) sends a list and keeps the page', async ({
    page,
  }) => {
    const bodies = await mockApi(page);
    const conditionsQ = () => {
      const d = structuredClone(DECIDE);
      d.question = {
        field: 'conditions',
        text: 'Hat die Person eine dieser chronischen Erkrankungen?',
        options: [
          { value: 'asthma', label: 'Asthma' },
          { value: 'copd', label: 'COPD' },
        ],
      };
      return d;
    };
    await page.route('**/api/decide', (r) => {
      const body = r.request().postDataJSON();
      bodies.push(body);
      const c = body.patient?.conditions;
      if (c != null && !Array.isArray(c)) return r.fulfill({ status: 422, json: { error: { code: 'invalid_input' } } });
      return r.fulfill({ json: Array.isArray(c) ? decideAfterNone() : conditionsQ() });
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await askExample(page);
    // move the case onto the conditions question by changing a fact through the bar
    await page
      .getByRole('button', { name: /Immunschwäche/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'keine', exact: true }).click();
    const q = page.getByRole('complementary');
    await expect(q.getByRole('heading', { level: 2 })).toContainText('chronischen');
    await expect(q.getByRole('button', { name: /^Keine davon/ })).toBeVisible();
    await q.getByRole('button', { name: /^Asthma/ }).click();
    await expect(page.locator('[data-key="herpes_zoster.recommended"]')).toHaveAttribute('data-tone', 'no');
    expect(bodies.at(-1).patient.conditions).toEqual(['asthma']);
    expect(bodies.every((b) => b.patient?.conditions == null || Array.isArray(b.patient.conditions))).toBe(true);
    expect(errors).toEqual([]);
  });

  test('for the patient: one sheet in the patient\'s language, a QR code with no personal fact, printable', async ({ page }) => {
    await mockApi(page);
    await askExample(page);
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Ihre Impfübersicht' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.ps-vac')).toHaveCount(DECIDE.vaccines.length);
    await expect(sheet.locator('.ps-qr svg')).toBeVisible();
    const text = await sheet.innerText();
    expect(text).not.toMatch(/shingrix|prevenar|comirnaty|spikevax|boostrix|arexvy|abrysvo|vaxigrip|efluelda|fluad/i);
    for (const q of ['Wo', 'Wer bezahlt', 'Nächster Termin']) await expect(sheet.getByText(q, { exact: true }).first()).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Drucken oder als PDF' })).toBeEnabled();
    await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    await noSevereA11y(page, 'patient sheet');
    // another language: asked again; while it loads, nothing of the previous language stays on the sheet
    const dialog = page.locator('dialog.cx-ps-dialog');
    await dialog.getByRole('button', { name: 'FR', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Votre résumé de vaccination' })).toBeVisible();
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/api/decide', async (r) => {
      await held;
      return r.fulfill({ json: { ...DECIDE, language: 'en' } });
    });
    await dialog.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(dialog.locator('.ps')).toHaveCount(0);
    await expect(dialog.getByText('Loading in the patient’s language')).toBeVisible();
    release();
    await expect(page.getByRole('dialog', { name: 'Your vaccination summary' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  });

  test('the sheet in another language never shows the answer of an earlier case', async ({ page }) => {
    await mockApi(page);
    await askExample(page);
    const dialog = page.locator('dialog.cx-ps-dialog');
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    await dialog.getByRole('button', { name: 'FR', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Votre résumé de vaccination' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Schliessen' }).or(dialog.getByRole('button', { name: 'Fermer' })).click();
    // the case changes: the open question is answered
    await page.getByRole('complementary').getByRole('button', { name: /^Nein/ }).click();
    await expect(page.locator('[data-key="herpes_zoster.recommended"]')).toHaveAttribute('data-tone', 'no');
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/api/decide', async (r) => {
      await held;
      return r.fallback();
    });
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    await dialog.getByRole('button', { name: 'FR', exact: true }).click();
    await expect(dialog.locator('.ps')).toHaveCount(0);
    release();
    await expect(dialog.locator('.ps')).toHaveCount(1);
  });

  test('the sheet button is the pharmacist’s: it follows the screen language and names the sheet’s language', async ({
    page,
  }) => {
    await mockApi(page, { age_years: '72 ans', canton: 'VD' }, 'fr');
    await openCounter(page);
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('72 ans, Lausanne, VD, grippe + Covid, remboursé ?');
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    // A French question switches the screen to French; the sheet will be in French.
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CH');
    await expect(page.getByRole('button', { name: 'Pour la personne (français)', exact: true })).toBeVisible();
    // The pharmacist switches the screen to English: the button follows, and still names French.
    await page.getByRole('button', { name: /^EN,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-CH');
    const open = page.getByRole('button', { name: 'For the patient (French)', exact: true });
    await expect(open).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pour la personne/ })).toHaveCount(0);
    // The sheet itself stays in the patient's language.
    await open.click();
    const sheet = page.getByRole('dialog', { name: 'Votre résumé de vaccination' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Fermer' }).click();
    await expect(sheet).toBeHidden();
  });

  test('public patient page: reads only the fragment and offers a calendar reminder', async ({ page }) => {
    await page.goto('/p/index.html?l=en#dtp.LQP.20270102~flu.RAP~bogus.ZZZ');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your vaccination summary');
    await expect(page.locator('section')).toHaveCount(2);
    await expect(page.getByRole('heading', { level: 2 }).first()).toContainText('Tetanus');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Add a calendar reminder' }).click();
    expect((await download).suggestedFilename()).toBe('dtp_booster-2027-01-02.ics');
    await page.getByRole('button', { name: 'DE', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ihre Impfübersicht');
    await noSevereA11y(page, 'public patient page');
    await noHorizontalScroll(page, 'public patient page');
  });

  test('install with navigator.install: the button calls it from the click', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'install', {
        configurable: true,
        value: () => {
          (window as any).__installs = ((window as any).__installs ?? 0) + 1;
          return Promise.resolve();
        },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'App installieren' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__installs)).toBe(1);
  });

  test('install: no button until the browser offers it, then one prompt and the button goes', async ({ page }) => {
    // Chromium 159 ships navigator.install; remove it to test the beforeinstallprompt path (Chrome and Edge before it).
    await page.addInitScript(() => delete (Navigator.prototype as any).install);
    await page.goto('/');
    const install = page.getByRole('button', { name: 'App installieren' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(install).toHaveCount(0);
    const prevented = await page.evaluate(() => {
      const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: () => {
          (window as any).__prompts = ((window as any).__prompts ?? 0) + 1;
          return Promise.resolve();
        },
        userChoice: Promise.resolve({ outcome: 'accepted' }),
      });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await install.click();
    await expect(install).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__prompts)).toBe(1);
    const manifest = await (await page.request.get('/manifest.webmanifest')).json();
    expect(manifest.id).toBe('/');
    for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok(), icon.src).toBe(true);
    expect(manifest.icons.some((i: any) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
  });
});

test.describe('booklet first on the Impfberatung', () => {
  test('lands on the Impfberatung: one main navigation with clear names, the booklet asked first', async ({ page }) => {
    await openCounter(page);
    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    await expect(nav).toHaveCount(1);
    // the Voice agent (#95) sits next to the Impfberatung
    await expect(nav.getByRole('button')).toHaveText(['Impfberatung', 'Sprachagent', 'Ausführliche Anamnese', 'Referenzquellen', 'Über VaxGuide CH']);
    await expect(nav.getByRole('button', { name: 'Impfberatung' })).toHaveAttribute('aria-current', 'page');
    const steps = page.getByRole('heading', { level: 2 });
    await expect(steps.nth(0)).toHaveText(/Impfausweis/);
    await expect(steps.nth(1)).toHaveText(/Was fragt die Person\?/);
    // the same navigation on every view, and the case stays while the pharmacist looks elsewhere
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('Grippe?');
    for (const view of ['Ausführliche Anamnese', 'Referenzquellen', 'Über VaxGuide CH', 'Impfberatung']) {
      await nav.getByRole('button', { name: view, exact: true }).click();
      await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(1);
      await expect(nav.getByRole('button', { name: view, exact: true })).toHaveAttribute('aria-current', 'page');
    }
    await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toHaveValue('Grippe?');
  });

  test('"Kein Impfausweis" folds the booklet step to one line and moves to the question', async ({ page }) => {
    await openCounter(page);
    await page.getByRole('button', { name: 'Kein Impfausweis' }).click();
    await expect(page.getByText('Ohne Impfausweis.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Was fragt die Person?' })).toBeFocused();
    await page.getByRole('button', { name: 'Doch Fotos hinzufügen' }).click();
    await expect(page.getByRole('button', { name: 'Fotos wählen' })).toBeVisible();
  });
});

/**
 * A made-up booklet page as the reader answers it: one dose the reader is sure of, one unclear date with two
 * readings, one other vaccine.
 */
const BOOKLET = {
  person: { birth_date: '1958-03-02', birth_date_raw: '02.03.58', canton: 'ZH' },
  entries: [
    { id: 'e1', vaccine: 'herpes_zoster', section_heading: 'Herpes zoster', date: '2025-11-10', date_raw: '10.11.25',
      product: 'Shingrix', lot: null, expiry_raw: null, confidence: 0.9, unclear: false, unclear_reason: null,
      alternatives: [], counts_for: 'herpes_zoster' },
    { id: 'e2', vaccine: 'tbe', section_heading: 'FSME', date: '2019-06-14', date_raw: '14.6.19?', product: 'Encepur',
      lot: null, expiry_raw: null, confidence: 0.4, unclear: true,
      unclear_reason: 'another reading of the date is 11.6.19', alternatives: ['2019-06-11'], counts_for: 'tbe' },
    { id: 'e3', vaccine: null, section_heading: 'Andere', date: '2001-01-01', date_raw: '2001', product: 'Typhim',
      lot: null, expiry_raw: null, confidence: 0.8, unclear: false, unclear_reason: null, alternatives: [],
      counts_for: 'other' },
  ],
};
const SCAN = { name: 'seite-1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };
const SUMMARY = '1 Seite(n) gelesen: 3 Einträge, davon 1 beurteilt. 1 Eintrag ist zu bestätigen.';

test.describe('booklet scans on the Impfberatung', () => {
  test('a scan alone starts the case: the sure dose counts, the unsure date is asked first and sent only once kept', async ({
    page,
  }) => {
    const bodies = await mockApi(page);
    let reads = 0;
    await page.route('**/api/booklet/read', (r) => {
      reads += 1;
      return r.fulfill({ json: BOOKLET });
    });
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    // read at once, before the question
    await expect(page.getByText(SUMMARY)).toBeVisible();
    expect(reads).toBe(1);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    // the booklet's canton is the home address, not where the vaccination is given: nothing is decided until the
    // pharmacist gives the canton (here through the fact bar, while the rail asks about the unsure entry)
    expect(bodies).toHaveLength(0);
    await page.getByRole('button', { name: /Angabe ergänzen/ }).click();
    await page.locator('.cx-more').getByRole('button', { name: 'Kanton', exact: true }).click();
    await page.locator('.cx-case select.cx-select').first().selectOption('ZH');
    await expect.poll(() => bodies.length).toBeGreaterThan(0);

    const panel = page.getByRole('region', { name: 'Impfausweis' });
    await expect(panel.getByText('Shingrix')).toBeVisible();
    await expect(panel.getByText('gelesen', { exact: true })).toBeVisible();
    // a vaccine outside the eight is listed as read, not assessed, and never sent (below)
    const other = panel.locator('[data-other="true"]');
    await expect(other).toHaveCount(1);
    await expect(other).toContainText('Typhim');
    await expect(other).toContainText('gelesen, nicht beurteilt');
    await expect(page.getByText('Vorläufig: 1 Eintrag im Impfausweis ist noch zu bestätigen. Er zählt erst danach.')).toBeVisible();

    // the unsure entry is not sent: only the sure dose, as documented
    const sent = bodies.at(-1);
    expect(sent.patient.birth_date).toBe('1958-03-02');
    expect(sent.patient.canton).toBe('ZH');
    expect(sent.patient.history).toEqual([
      { vaccine: 'herpes_zoster', date: '2025-11-10', product: 'Shingrix', source: 'booklet', confirmed: true },
    ]);
    await expect(page.getByRole('button', { name: /Geburtsdatum/ })).toContainText('02.03.1958');

    // the rail asks about it before the engine's question: the two readings, another date, or strike
    const check = page.getByRole('region', { name: /FSME|tbe/i });
    await expect(page.getByText('Im Impfausweis nachsehen')).toBeVisible();
    await expect(check.getByText('Welches Datum steht im Ausweis?')).toBeVisible();
    await check.getByRole('button', { name: '11.06.2019' }).click();
    await expect.poll(() => bodies.at(-1)?.patient.history?.length).toBe(2);
    expect(bodies.at(-1).patient.history[1]).toEqual({
      vaccine: 'tbe', date: '2019-06-11', product: 'Encepur', source: 'booklet', confirmed: true,
    });
    await expect(panel.getByText('bestätigt')).toBeVisible();
    await expect(page.getByText(/übernommen/)).toBeVisible();
    await expect(page.getByText('Im Impfausweis nachsehen')).toHaveCount(0);
    await expect(page.getByText(/^Vorläufig/)).toHaveCount(0);
  });

  test('scan first, then the question: the question is read, the dose joins it, and survives an edited question', async ({
    page,
  }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: BOOKLET }));
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText(SUMMARY)).toBeVisible();
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
    await expect(page.getByRole('region', { name: 'Impfausweis' }).getByText('Shingrix')).toBeVisible();
    // the typed age wins over the booklet's birth date
    await expect.poll(() => bodies.at(-1)?.patient.age_years).toBe(55);
    expect(bodies.at(-1).patient.birth_date ?? null).toBeNull();

    await page.getByRole('button', { name: 'Frage ändern' }).click();
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(`${QUESTION} Und Covid?`);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('region', { name: 'Impfausweis' }).getByText('Shingrix')).toBeVisible();
    await expect.poll(() => bodies.at(-1)?.patient.history?.length).toBe(1);
  });

  test('a question sent while the photos are still read keeps both: the read joins the question, never replaces it', async ({
    page,
  }) => {
    const bodies = await mockApi(page);
    // the page takes a moment; the question takes longer, so the read ends while the question is in flight
    await page.route('**/api/booklet/read', async (r) => {
      await new Promise((ok) => setTimeout(ok, 600));
      await r.fulfill({ json: BOOKLET });
    });
    await page.route('**/api/ask', async (r) => {
      await new Promise((ok) => setTimeout(ok, 1800));
      await r.fallback();
    });
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
    await expect(page.getByRole('region', { name: 'Impfausweis' }).getByText('Shingrix')).toBeVisible();
    await expect.poll(() => bodies.at(-1)?.patient.age_years).toBe(55);
    expect(bodies.at(-1).patient.history).toHaveLength(1);
  });

  test('Streichen takes a sure dose out of what the engine sees; striking an unsure entry sends nothing', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: BOOKLET }));
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText(SUMMARY)).toBeVisible();
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    // the booklet never sets the canton: give it, so the engine is asked and sees the booklet's doses
    await page.getByRole('button', { name: /Angabe ergänzen/ }).click();
    await page.locator('.cx-more').getByRole('button', { name: 'Kanton', exact: true }).click();
    await page.locator('.cx-case select.cx-select').first().selectOption('ZH');
    await expect.poll(() => bodies.at(-1)?.patient.history?.length).toBe(1);
    const panel = page.getByRole('region', { name: 'Impfausweis' });
    await expect(panel.getByText('Shingrix')).toBeVisible();

    // the same page read again adds no dose and asks nothing twice
    await panel.locator('input[name="counter-scans"]').setInputFiles({ ...SCAN, name: 'seite-2.jpg' });
    await expect(panel.getByText('2 Seite(n) gelesen: 3 Einträge, davon 1 beurteilt. 1 Eintrag ist zu bestätigen.')).toBeVisible();
    await expect(panel.locator('[data-other="true"]')).toHaveCount(1);

    // previews of the second read may still load in the background, so the check is what the engine sees, not how
    // many requests it gets: no request after the strike carries a different dose history
    const before = bodies.length;
    const history = JSON.stringify(bodies.at(-1)?.patient.history ?? []);
    await page.getByRole('button', { name: 'Streichen, keine gültige Impfung' }).click();
    await expect(page.getByText('Im Impfausweis nachsehen')).toHaveCount(0);
    expect(bodies.slice(before).map((b) => JSON.stringify(b.patient.history ?? []))).toEqual(
      bodies.slice(before).map(() => history),
    );

    const sent = bodies.length;
    await panel.getByRole('button', { name: 'Streichen' }).click();
    await expect.poll(() => bodies.length).toBeGreaterThan(sent);
    await expect.poll(() => bodies.at(-1)?.patient.history ?? []).toEqual([]);
    // the first request after the strike is the sure dose's: the struck entry was never sent, not even late
    expect(bodies[before].patient.history ?? []).toEqual([]);
    await expect(panel.getByText('Shingrix')).toHaveCount(0);
  });

  test('New case stops a read still running: its doses never appear in the next case', async ({ page }) => {
    await mockApi(page);
    let release!: () => void;
    const held = new Promise<void>((ok) => (release = ok));
    await page.route('**/api/booklet/read', async (r) => {
      await held;
      await r.fulfill({ json: BOOKLET }).catch(() => undefined);
    });
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText('Seite 1 von 1 wird gelesen, auf einer eigenen NVIDIA-L40S-GPU.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
    await page.getByRole('button', { name: 'Neuer Fall' }).click();
    release();
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
    await expect(page.getByText('Shingrix')).toHaveCount(0);
    await expect(page.getByText('Im Impfausweis nachsehen')).toHaveCount(0);
  });

  test('a page the reader cannot read is counted, and the case still answers', async ({ page }) => {
    await mockApi(page);
    await page.route('**/api/booklet/read', (r) =>
      r.fulfill({ status: 502, json: { error: { code: 'reader_unavailable', message: 'x', field: null } } }),
    );
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText(/1 Seite konnte nicht gelesen werden\./)).toBeVisible();
    // The failed page is not also reported as read (Codex's reproduction of #103).
    await expect(page.getByText(/gelesen:/)).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
  });
});

/* ---------------------------------------------------------------------------------------------------------------
 * Audit fixes on the counter: out-of-scope answers (I3), unplaced booklet entries, the reading banner, the last-dose
 * date question (I1), booklet corrections, and the patient sheet's next date (I2). The engine is mocked: each test
 * overrides only the fields it needs on a copy of the contract example.
 * ------------------------------------------------------------------------------------------------------------- */

const ALL8: [string, string][] = [
  ['influenza', 'Grippe'],
  ['covid19', 'Covid-19'],
  ['tbe', 'FSME'],
  ['herpes_zoster', 'Gürtelrose'],
  ['dtp_booster', 'Tetanus'],
  ['pneumococcal', 'Pneumokokken'],
  ['meningococcal_acwy', 'Meningokokken'],
  ['rsv', 'RSV'],
];
const META8 = { ...META, vaccines: ALL8.map(([id, l]) => ({ id, label: { de: l, fr: l, en: l } })) };

/** A decision with no open question: every answer settled, as far as the engine is concerned. */
function settled() {
  const d = structuredClone(DECIDE);
  d.question = null;
  return d;
}

async function askOutOfScope(page: Page, read: Record<string, unknown>, answer: string, decision: unknown = null) {
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: 'de',
        recognised: true,
        missing: [],
        read: {
          language: 'de',
          vaccines: [],
          out_of_scope: [{ vaccine: 'hpv', words: 'HPV' }],
          patient: { canton: 'ZH', age_years: 25 },
          evidence: { age_years: '25-jährige', canton: 'Zürich' },
          open: [],
          recognised: true,
          ...read,
        },
        decision,
        answer,
      },
    }),
  );
}

const HPV_ANSWER = 'HPV: gehört nicht zu den acht Impfungen dieses Werkzeugs, dazu gibt es hier keine Antwort.';

test.describe('a question outside the eight vaccines (I3)', () => {
  test('names the vaccine, shows the engine\'s answer and where to check, never "everything is known"', async ({ page }) => {
    const bodies = await mockApi(page);
    await askOutOfScope(page, {}, HPV_ANSWER);
    await askExample(page, '25-jährige Frau aus Zürich, wohne in Zürich, möchte HPV-Impfung.');
    await expect(page.getByRole('heading', { name: 'HPV: nicht in diesem Werkzeug' })).toBeVisible();
    await expect(page.getByText(HPV_ANSWER)).toBeVisible();
    // the engine gave no pointer: the general places to check, from the plan's own references
    await expect(page.getByText(/Schweizerischen Impfplan 2026.*Reisemedizin \(EKRM\)/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Impfungen/ })).toContainText('HPV (nicht im Umfang)');
    const body = await page.locator('body').innerText();
    expect(body).not.toContain('[object Object]');
    expect(body).not.toContain('alle acht');
    await expect(page.getByText('Alles Nötige ist bekannt')).toHaveCount(0);
    await expect(page.getByText('Keine offene Angabe ändert das Ergebnis.')).toHaveCount(0);
    await expect(page.getByRole('complementary').getByRole('heading', { name: 'Keine Beurteilung hier' })).toBeVisible();
    // nothing is assessed for "all eight" behind the person's back
    expect(bodies).toHaveLength(0);
    await noHorizontalScroll(page, 'out of scope');
  });

  test('a pointer from the engine is shown with the vaccine, and replaces the general one', async ({ page }) => {
    await mockApi(page);
    const pointer = 'Reiseimpfung: reisemedizinische Beratung';
    await askOutOfScope(
      page,
      { out_of_scope: [{ vaccine: 'yellow_fever', words: 'Gelbfieber', pointer }] },
      'Gelbfieber: gehört nicht zu den acht Impfungen dieses Werkzeugs.',
    );
    await askExample(page, 'Frau 30, wohne in Zürich, Gelbfieber-Impfung für Reise nach Brasilien?');
    await expect(page.getByRole('heading', { name: 'Gelbfieber: nicht in diesem Werkzeug' })).toBeVisible();
    await expect(page.getByText(`Gelbfieber: ${pointer}`)).toBeVisible();
    await expect(page.locator('.cx-engine-answer-where')).toHaveCount(0);
  });

  test('the engine\'s pointer as source passages: its answer says where, the passage opens, no second instruction', async ({
    page,
  }) => {
    await mockApi(page);
    // the shape the ask reader sends (task/ask-reading 4e869bf): pointer {kind, citations}, where to check in the answer
    const cite = {
      doc_id: 'D01', title: 'Schweizerischer Impfplan 2026', version: 'Stand Februar 2026', page: 14, section: '1.4 b',
      quote: 'Impfung gegen humane Papillomviren (HPV) bei 20- bis 26-jährigen jungen Erwachsenen',
      url: 'https://www.bag.admin.ch/impfplan.pdf#page=14',
    };
    const answer = `${HPV_ANSWER}\nHPV: im Schweizerischen Impfplan 2026 nachschlagen (Kapitel 1.4 b, Seite 14).`;
    await askOutOfScope(page, { out_of_scope: [{ vaccine: 'hpv', words: 'HPV', pointer: { kind: 'plan', citations: [cite] } }] }, answer);
    await askExample(page, '25-jährige Frau, wohne in Zürich, möchte HPV-Impfung.');
    await expect(page.getByText('HPV: im Schweizerischen Impfplan 2026 nachschlagen (Kapitel 1.4 b, Seite 14).')).toBeVisible();
    const link = page.getByRole('link', { name: 'Impfplan, Kapitel 1.4 b, S. 14' });
    await expect(link).toHaveAttribute('href', cite.url);
    await expect(page.locator('.cx-engine-answer-where')).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain('[object Object]');
  });

  test('beside vaccines it assesses: the decision stands, the other vaccine is named with its pointer', async ({ page }) => {
    await mockApi(page);
    await askOutOfScope(
      page,
      { vaccines: ['influenza', 'herpes_zoster'], out_of_scope: [{ vaccine: 'hpv', words: 'HPV', pointer: 'Impfplan 2026, Kapitel HPV' }] },
      'Grippe: ... (the long decision summary)',
      DECIDE,
    );
    await askExample(page, 'Frau 55, wohne in Zürich, Grippe, Gürtelrose und HPV?');
    await expect(page.getByText('Nicht im Umfang: HPV (Impfplan 2026, Kapitel HPV)')).toBeVisible();
    await expect(page.locator('[data-key="influenza.recommended"]')).toBeVisible();
    await expect(page.getByText('(the long decision summary)')).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain('[object Object]');
  });

  test('with a booklet already read, an out-of-scope question still decides nothing for all eight', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: BOOKLET }));
    await askOutOfScope(page, {}, HPV_ANSWER);
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    await expect(page.getByText(SUMMARY)).toBeVisible();
    // the booklet never sets the canton (it is the home address), so the read alone decides nothing; the question
    // below names a canton, and still nothing is decided for the eight
    expect(bodies).toHaveLength(0);
    const afterScan = bodies.length;
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('Frau 25, wohne in Zürich, HPV?');
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { name: 'HPV: nicht in diesem Werkzeug' })).toBeVisible();
    await expect(page.getByText(HPV_ANSWER)).toBeVisible();
    await expect(page.locator('[data-key="influenza.recommended"]')).toHaveCount(0);
    expect(bodies.length).toBe(afterScan);
  });
});

const UNPLACED = {
  person: null,
  entries: [
    { id: 'u1', vaccine: null, section_heading: 'Andere', date: '2024-10-21', date_raw: '21.10.2024', product: 'Pevamar 20',
      lot: null, expiry_raw: null, confidence: 0.5, unclear: true, unclear_reason: 'the vaccine is not recognised',
      alternatives: [], counts_for: null },
    { id: 'u2', vaccine: null, section_heading: 'Andere', date: null, date_raw: 'Herbst 2023', product: 'Typhim',
      lot: null, expiry_raw: null, confidence: 0.5, unclear: true, unclear_reason: 'the vaccine is not recognised',
      alternatives: [], counts_for: null },
  ],
};

test.describe('booklet entries the reader could not place', () => {
  test('make the screen provisional until each is assigned a vaccine or left out', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/meta', (r) => r.fulfill({ json: META8 }));
    await page.route('**/api/decide', (r) => {
      bodies.push(r.request().postDataJSON());
      return r.fulfill({ json: settled() });
    });
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: UNPLACED }));
    await askExample(page);
    const panel = page.getByRole('region', { name: 'Impfausweis' });
    await panel.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    const banner = page.getByText(
      'Vorläufig: 2 Einträge im Impfausweis sind keiner Impfung zugeordnet. Antworten können sich ändern.',
    );
    await expect(banner).toBeVisible();
    const rail = page.getByRole('complementary');
    await expect(rail.getByRole('heading', { name: 'Noch 2 Einträge zuordnen' })).toBeVisible();
    await expect(page.getByText('Alles Nötige ist bekannt')).toHaveCount(0);

    // the first: assign the vaccine; the date the reader read is already filled in
    await panel.getByRole('button', { name: 'Impfung zuordnen' }).first().click();
    await panel.getByLabel('Impfung', { exact: true }).selectOption('pneumococcal');
    await expect(panel.getByLabel('Datum im Ausweis')).toHaveValue('2024-10-21');
    await panel.getByRole('button', { name: 'Zuordnen', exact: true }).click();
    await expect
      .poll(() => bodies.at(-1)?.patient.history)
      .toEqual([{ vaccine: 'pneumococcal', date: '2024-10-21', product: 'Pevamar 20', source: 'booklet', confirmed: true }]);
    await expect(page.getByText(/^Vorläufig: 1 Eintrag im Impfausweis ist keiner Impfung zugeordnet/)).toBeVisible();

    // the second is no dose of the eight: left out, and nothing is sent for it
    const sent = bodies.length;
    await panel.getByRole('button', { name: 'Weglassen' }).click();
    await expect(page.getByText(/^Vorläufig/)).toHaveCount(0);
    // the rail is back to the engine's own state (here: answers left open with their reason in the cell)
    await expect(rail.getByRole('heading', { name: /Einträge? zuordnen/ })).toHaveCount(0);
    await expect(rail.getByRole('heading', { name: /bleib(t|en) offen|Alles Nötige ist bekannt/ })).toBeVisible();
    expect(bodies.length).toBe(sent);
  });
});

test.describe('while the booklet is read', () => {
  for (const width of [1440, 375]) {
    test(`the reading banner stands above the answers in the first viewport, the answers dimmed (${width} px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width > 600 ? 900 : 812 });
      await mockApi(page);
      let release!: () => void;
      const held = new Promise<void>((ok) => (release = ok));
      await page.route('**/api/booklet/read', async (r) => {
        await held;
        await r.fulfill({ json: BOOKLET });
      });
      await askExample(page);
      await page.getByRole('region', { name: 'Impfausweis' }).locator('input[name="counter-scans"]').setInputFiles(SCAN);
      const banner = page.getByText('Impfausweis wird gelesen (Seite 1 von 1). Antworten können sich noch ändern.');
      await expect(banner).toBeVisible();
      const b = (await banner.boundingBox())!;
      const sheet = (await page.locator('.cx-sheetwrap').boundingBox())!;
      const question = (await page.getByRole('complementary').boundingBox())!;
      expect(b.y, 'banner above the question').toBeLessThan(question.y);
      const vh = page.viewportSize()!.height;
      expect(b.y + b.height, 'banner inside the first viewport').toBeLessThanOrEqual(vh);
      expect(b.y, 'banner above the answers').toBeLessThan(sheet.y);
      await expect(page.locator('.cx-sheetwrap')).toHaveAttribute('aria-busy', 'true');
      await expect
        .poll(() => page.locator('.cx-sheetwrap').evaluate((e) => Number(getComputedStyle(e).opacity)))
        .toBeLessThan(1);
      await expect(page.getByRole('complementary').getByText('Alles Nötige ist bekannt')).toHaveCount(0);
      await noHorizontalScroll(page, `reading ${width}`);
      release();
      await expect(banner).toHaveCount(0);
      await expect(page.locator('.cx-sheetwrap')).not.toHaveAttribute('aria-busy', 'true');
    });
  }
});

/** I1: the tetanus booster with a booklet but no date in it: the engine asks for the last dose's date. */
function lastDoseQ() {
  const d = structuredClone(DECIDE);
  d.question = {
    field: 'last_dose.dtp_booster',
    text: 'Wann war die letzte Tetanusimpfung (Datum im Impfausweis)?',
    input: 'date',
    options: [{ value: 'unknown', label: 'Unbekannt, nicht im Ausweis' }],
    changes: ['herpes_zoster.recommended'],
  };
  return d;
}

test.describe('the last dose date (I1)', () => {
  async function setup(page: Page) {
    const bodies = await mockApi(page);
    await page.route('**/api/decide', (r) => {
      const body = r.request().postDataJSON();
      bodies.push(body);
      const p = body.patient ?? {};
      const answered = (p.history ?? []).some((h: any) => h.vaccine === 'dtp_booster') || p.vaccination_record_available === false;
      return r.fulfill({ json: answered ? settled() : lastDoseQ() });
    });
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de', recognised: true, missing: [], answer: '',
          read: { language: 'de', vaccines: ['influenza', 'herpes_zoster'], out_of_scope: [], open: [], recognised: true,
            patient: { canton: 'ZH', age_years: 40, vaccination_record_available: true }, evidence: { age_years: 'bin 40', canton: 'Zürich' } },
          decision: lastDoseQ(),
        },
      }),
    );
    await askExample(page, 'Ich bin 40, wohne in Zürich, Impfausweis dabei. Tetanus fällig?');
    return bodies;
  }

  test('a date answers it as a dose the person states', async ({ page }) => {
    const bodies = await setup(page);
    const rail = page.getByRole('complementary');
    await expect(rail.getByRole('heading', { name: /letzte Tetanusimpfung/ })).toBeVisible();
    const date = rail.getByRole('textbox', { name: /letzte Tetanusimpfung/ }).or(rail.locator('input[type="date"]'));
    await expect(date).toHaveAttribute('aria-label', /letzte Tetanusimpfung/);
    await expect(rail.getByRole('button', { name: /^Unbekannt/ })).toBeVisible();
    await expect(rail.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
    await date.fill('2012-05-01');
    await rail.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(page.getByText(/Letzte Dosis .*: 01\.05\.2012/)).toBeVisible();
    // the stated dose is listed with the others and can be corrected or struck
    const stated = page.getByRole('region', { name: 'Impfausweis' }).locator('.cx-dose').filter({ hasText: '01.05.2012' });
    await expect(stated.getByText('von der Person angegeben')).toBeVisible();
    await expect(stated.getByRole('button', { name: 'Streichen' })).toBeVisible();
    await expect(rail.getByRole('heading', { name: /letzte Tetanusimpfung/ })).toHaveCount(0);
    expect(bodies.at(-1).patient.history).toEqual([
      { vaccine: 'dtp_booster', date: '2012-05-01', source: 'patient', confirmed: true },
    ]);
    expect(bodies.every((b) => !('last_dose.dtp_booster' in (b.patient ?? {})))).toBe(true);
  });

  test('"unknown" means no record to look in: assessed without it', async ({ page }) => {
    const bodies = await setup(page);
    const rail = page.getByRole('complementary');
    await rail.getByRole('button', { name: /^Unbekannt/ }).click();
    await expect(page.getByText(/Letzte Dosis .*: unbekannt, ohne Impfausweis beurteilt/)).toBeVisible();
    await expect(rail.getByRole('heading', { name: /letzte Tetanusimpfung/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Impfausweis da/ })).toContainText('Nein');
    expect(bodies.at(-1).patient.vaccination_record_available).toBe(false);
    expect(bodies.at(-1).patient.history ?? []).toEqual([]);
  });
});

/** A real (tiny) PNG, so the crop can be drawn. */
const PHOTO = {
  name: 'seite-1.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAIAAADmAupWAAAAY0lEQVR4nO3PsQkAMAwDwQyW/clYKVPFncGCUy/4W7vcKZf4XYnRwMDAwFHRwMDADzwzq+8LnBANDAwMHBUNDFyAZ2b1fYETooGBgYGjooGBC/DMrL4vcEI0MDAwcFQ0MPB/F0UIDB50eycnAAAAAElFTkSuQmCC',
    'base64',
  ),
};

test.describe('correcting a booklet read on the counter', () => {
  test('the crop of the entry, a corrected vaccine, a missed dose added and a read dose changed', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/meta', (r) => r.fulfill({ json: META8 }));
    const read = structuredClone(BOOKLET);
    Object.assign(read.entries[1]!, { crop: { x: 0.1, y: 0.4, w: 0.6, h: 0.15 }, note: 'written in the herpes_zoster table' });
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: read }));
    await openCounter(page);
    await page.locator('input[name="counter-scans"]').setInputFiles(PHOTO);
    await expect(page.getByText(SUMMARY)).toBeVisible();
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    // the booklet never sets the canton: give it, so the engine is asked and sees the booklet's doses
    await page.getByRole('button', { name: /Angabe ergänzen/ }).click();
    await page.locator('.cx-more').getByRole('button', { name: 'Kanton', exact: true }).click();
    await page.locator('.cx-case select.cx-select').first().selectOption('ZH');
    await expect.poll(() => bodies.length).toBeGreaterThan(0);

    const check = page.getByRole('complementary');
    const crop = check.getByRole('img', { name: 'Ausschnitt aus Seite 1: FSME' });
    await expect(crop).toBeVisible();
    await expect.poll(() => crop.evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(1);
    // the photo opens full size, to read the handwriting
    await check.getByRole('button', { name: 'Foto vergrössern' }).click();
    const full = page.getByRole('dialog', { name: 'Ausschnitt aus Seite 1: FSME' });
    await expect(full.getByRole('img', { name: 'Ausschnitt aus Seite 1: FSME' })).toBeVisible();
    await full.getByRole('button', { name: 'Schliessen' }).click();
    await expect(full).toBeHidden();
    // the reader's own English note, in the pharmacist's language
    await expect(check.getByText('Vermerk: steht in der Tabelle Gürtelrose')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('written in the');

    // the booklet says tetanus, not FSME: corrected, and the FSME product is not sent with it
    await check.getByLabel('Impfung laut Ausweis').selectOption('dtp_booster');
    await check.getByRole('button', { name: '11.06.2019' }).click();
    await expect.poll(() => bodies.at(-1)?.patient.history?.[1]).toEqual({
      vaccine: 'dtp_booster', date: '2019-06-11', product: null, source: 'booklet', confirmed: true,
    });

    const panel = page.getByRole('region', { name: 'Impfausweis' });
    // a dose the reader missed
    await panel.getByRole('button', { name: '+ Impfung ergänzen' }).click();
    await panel.getByLabel('Impfung', { exact: true }).selectOption('tbe');
    await panel.getByLabel('Datum im Ausweis').fill('2022-04-02');
    await panel.getByRole('button', { name: 'Ergänzen' }).click();
    await expect
      .poll(() => bodies.at(-1)?.patient.history?.find((h: any) => h.vaccine === 'tbe'))
      .toEqual({ vaccine: 'tbe', date: '2022-04-02', product: null, source: 'booklet', confirmed: true });
    await expect(page.getByText('Impfausweis: FSME vom 02.04.2022 ergänzt')).toBeVisible();

    // a read dose with the wrong day
    await panel.getByRole('button', { name: /Gürtelrose vom 10\.11\.2025 ändern/ }).click();
    await panel.getByLabel('Datum im Ausweis').fill('2025-11-12');
    await panel.getByRole('button', { name: 'Übernehmen' }).click();
    await expect.poll(() => bodies.at(-1)?.patient.history?.filter((h: any) => h.vaccine === 'herpes_zoster')).toEqual([
      { vaccine: 'herpes_zoster', date: '2025-11-12', product: 'Shingrix', source: 'booklet', confirmed: true },
    ]);
    await noHorizontalScroll(page, 'booklet corrections');
  });
});

/**
 * I2: shingles due now with its second dose two months after today's; a tetanus booster sent to the doctor. With
 * overdue, shingles carries the date it fell due as next_due, as the engine sends it for an overdue dose.
 */
function sheetDecision(overdue = false) {
  const d = structuredClone(DECIDE);
  const hz = d.vaccines.find((v: any) => v.vaccine === 'herpes_zoster');
  Object.assign(hz, { status: 'due_now', next_due: overdue ? '2010-05-01' : null, next_if_given_today: '2027-02-05' });
  hz.recommended = { ...hz.recommended, value: 'recommended', reason: 'Ab 65: 2 Dosen dTpa +0, +2 Mt (unbekannter Status).' };
  hz.pharmacy = { ...hz.pharmacy, value: 'allowed' };
  const flu = d.vaccines.find((v: any) => v.vaccine === 'influenza');
  Object.assign(flu, { status: 'doctor_needed', next_due: null, next_if_given_today: null });
  flu.pharmacy = { ...flu.pharmacy, value: 'doctor_needed' };
  return d;
}

test.describe('the patient sheet (I2)', () => {
  test('the next date if vaccinated today, a doctor\'s appointment, plain words and a calendar file', async ({ page }) => {
    await mockApi(page);
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de', recognised: true, missing: [], answer: '',
          read: { language: 'de', vaccines: ['influenza', 'herpes_zoster'], out_of_scope: [], open: [], recognised: true,
            patient: { canton: 'ZH', age_years: 66 }, evidence: { age_years: 'bin 66', canton: 'Zürich' } },
          decision: sheetDecision(),
        },
      }),
    );
    await page.route('**/api/decide', (r) => r.fulfill({ json: { ...sheetDecision(), language: r.request().postDataJSON().language } }));
    await askExample(page, 'Ich bin 66 und wohne in Zürich. Gürtelrose und Grippe?');
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Ihre Impfübersicht' });
    const hz = sheet.locator('.ps-vac').filter({ hasText: 'Gürtelrose' });
    await expect(hz.getByText('5. Februar 2027')).toBeVisible();
    await expect(hz.getByText('falls heute geimpft')).toBeVisible();
    await expect(hz.getByText('Diese Impfung wird Ihnen jetzt empfohlen.')).toBeVisible();
    const flu = sheet.locator('.ps-vac').filter({ hasText: 'Grippe' });
    await expect(flu.getByText('Termin in der Arztpraxis vereinbaren')).toBeVisible();
    const text = await sheet.locator('.ps').innerText();
    expect(text).not.toContain('Kein weiterer Termin');
    expect(text).not.toMatch(/dTpa|\+0|unbekannter Status/);
    // the calendar file for the next dose, on this device
    const download = page.waitForEvent('download');
    await sheet.getByRole('button', { name: /In den Kalender \(\.ics\): Gürtelrose/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('herpes_zoster-2027-02-05.ics');
    const ics = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8');
    expect(ics).toContain('DTSTART;VALUE=DATE:20270205');
    // the print copy has no buttons, and the operator is told the QR code points to this machine only
    await expect(sheet.locator('.ps button')).toHaveCount(0);
    await expect(sheet.getByText(/VITE_PATIENT_PAGE_URL/)).toBeVisible();
    // in French: no German left on the sheet
    await page.locator('dialog.cx-ps-dialog').getByRole('button', { name: 'FR', exact: true }).click();
    const fr = page.getByRole('dialog', { name: 'Votre résumé de vaccination' });
    await expect(fr.locator('.ps').getByText('si la vaccination est faite aujourd’hui')).toBeVisible();
    await expect(fr.getByText('Prendre rendez-vous chez le médecin')).toBeVisible();
    expect(await fr.locator('.ps').innerText()).not.toMatch(/Termin|falls heute|Arztpraxis|empfohlen\b/);
    await noSevereA11y(page, 'patient sheet with reminders');
  });

  test('the vaccination itself: a day and time the pharmacist sets, on the sheet, in the QR link and on the phone', async ({ page }) => {
    await mockApi(page);
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de', recognised: true, missing: [], answer: '',
          read: { language: 'de', vaccines: ['influenza', 'herpes_zoster'], out_of_scope: [], open: [], recognised: true,
            patient: { canton: 'ZH', age_years: 66 }, evidence: { age_years: 'bin 66', canton: 'Zürich' } },
          decision: sheetDecision(),
        },
      }),
    );
    await page.route('**/api/decide', (r) => r.fulfill({ json: { ...sheetDecision(), language: r.request().postDataJSON().language } }));
    await askExample(page, 'Ich bin 66 und wohne in Zürich. Gürtelrose und Grippe?');
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Ihre Impfübersicht' });
    const block = sheet.locator('.ps-appt');
    // shingles is given here now; the flu goes to the doctor and stays out of the appointment
    await expect(block.getByText('Ihr Impftermin')).toBeVisible();
    await expect(block.getByText('Impfung in der Apotheke: Gürtelrose', { exact: true })).toBeVisible();
    const controls = sheet.getByRole('group', { name: 'Impftermin hier in der Apotheke' });
    // a day before the decision's date is no appointment
    await controls.getByLabel('Datum').fill('2026-12-01');
    await expect(block).toHaveCount(0);
    expect(await sheet.locator('.ps-qr').getAttribute('data-link')).not.toContain('~@');
    await controls.getByLabel('Datum').fill('2026-12-09');
    await controls.getByLabel('Uhrzeit').fill('14:30');
    await expect(block.getByText('Mittwoch, 9. Dezember 2026 um 14:30')).toBeVisible();
    const link = (await sheet.locator('.ps-qr').getAttribute('data-link'))!;
    expect(link).toContain('~@202612091430.hz');
    // the calendar file on this device
    const download = page.waitForEvent('download');
    await controls.getByRole('button', { name: 'Impftermin in den Kalender eintragen' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('appointment-2026-12-09.ics');
    const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8');
    expect(text).toContain('DTSTART:20261209T143000');
    expect(text).toContain('SUMMARY:Impfung in der Apotheke: Gürtelrose');
    // the print copy still has no controls
    await expect(sheet.locator('.ps button, .ps input')).toHaveCount(0);
    await noSevereA11y(page, 'patient sheet with the appointment');
    // the phone page the QR code opens: the appointment first, with its own calendar reminder
    await page.goto(`/p/index.html${link.slice(link.indexOf('?'))}`);
    await expect(page.getByRole('heading', { name: 'Ihr Impftermin' })).toBeVisible();
    await expect(page.getByText('Mittwoch, 9. Dezember 2026 um 14:30')).toBeVisible();
    const phone = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Impftermin in den Kalender eintragen' }).click();
    expect((await phone).suggestedFilename()).toBe('appointment-2026-12-09.ics');
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.getByText('Wednesday, 9 December 2026 at 14:30')).toBeVisible();
    await expect(page.getByText('Vaccination at the pharmacy: Shingles')).toBeVisible();
  });

  test('a dose already overdue gives the date after a dose today, never the date it fell due', async ({ page }) => {
    await mockApi(page);
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de', recognised: true, missing: [], answer: '',
          read: { language: 'de', vaccines: ['influenza', 'herpes_zoster'], out_of_scope: [], open: [], recognised: true,
            patient: { canton: 'ZH', age_years: 66 }, evidence: { age_years: 'bin 66', canton: 'Zürich' } },
          decision: sheetDecision(true),
        },
      }),
    );
    await askExample(page, 'Ich bin 66 und wohne in Zürich. Gürtelrose und Grippe?');
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Ihre Impfübersicht' });
    const hz = sheet.locator('.ps-vac').filter({ hasText: 'Gürtelrose' });
    await expect(hz.getByText('5. Februar 2027')).toBeVisible();
    await expect(hz.getByText('falls heute geimpft')).toBeVisible();
    expect(await sheet.locator('.ps').innerText()).not.toContain('2010');
    await expect(sheet.getByRole('button', { name: /In den Kalender \(\.ics\): Gürtelrose/ })).toBeVisible();
  });

  test('the phone page says the date holds if vaccinated today, and offers the reminder', async ({ page }) => {
    await page.goto('/p/index.html?l=de#hz.RAN.20270205t~flu.RDN');
    await expect(page.getByText('Nächster Termin (falls heute geimpft)')).toBeVisible();
    await expect(page.getByText('5. Februar 2027')).toBeVisible();
    await expect(page.getByText('Termin in der Arztpraxis vereinbaren')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kalendererinnerung hinzufügen' })).toHaveCount(1);
  });
});

/* ---------- repair round: the product decides pneumococcal, a refused date is answered again, French sources ---------- */

/** The organisers' booklet B8, page 1 entry e3 as the reader returns it (stored read): first read Pevamar 20. */
const B8_UNPLACED = {
  person: { birth_date: '1958-07-22', birth_date_raw: '22.07.1958', canton: null },
  entries: [
    { id: 'e3', vaccine: null, section_heading: 'Vaccinations de base', date: '2024-10-21', date_raw: '21.10.2024',
      product: 'Pevamar 20', lot: null, expiry_raw: null, confidence: 0.5, unclear: true,
      unclear_reason: 'a second read gives the vaccine as Prevenar 20; the vaccine is not recognised',
      alternatives: [], counts_for: null },
  ],
};

test.describe('the product as the booklet gives it (pneumococcal type)', () => {
  test('the second read is shown and starts the product; a product-only correction is sent', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/meta', (r) => r.fulfill({ json: META8 }));
    await page.route('**/api/decide', (r) => {
      bodies.push(r.request().postDataJSON());
      return r.fulfill({ json: settled() });
    });
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: B8_UNPLACED }));
    await askExample(page);
    const panel = page.getByRole('region', { name: 'Impfausweis' });
    await panel.locator('input[name="counter-scans"]').setInputFiles(SCAN);
    const row = panel.locator('.cx-unread-row').filter({ hasText: 'Pevamar 20' });
    await expect(row.getByText('Zweite Lesung: Prevenar 20')).toBeVisible();

    await row.getByRole('button', { name: 'Impfung zuordnen' }).click();
    await panel.getByLabel('Impfung', { exact: true }).selectOption('pneumococcal');
    const product = panel.getByLabel('Produkt im Ausweis');
    await expect(product).toHaveValue('Prevenar 20');
    await expect(panel.getByText(/Aus der zweiten Lesung übernommen/)).toBeVisible();
    await expect(panel.getByText(/Bei Pneumokokken entscheidet der Impfstofftyp/)).toBeVisible();
    await panel.getByRole('button', { name: 'Zuordnen', exact: true }).click();
    await expect
      .poll(() => bodies.at(-1)?.patient.history)
      .toEqual([{ vaccine: 'pneumococcal', date: '2024-10-21', product: 'Prevenar 20', source: 'booklet', confirmed: true }]);

    // the pharmacist reads PCV13 in the booklet: only the product changes, and it is sent
    const sent = bodies.length;
    await panel.getByRole('button', { name: /ändern$/ }).first().click();
    await panel.getByLabel('Produkt im Ausweis').fill('PCV13');
    await panel.getByRole('button', { name: 'Übernehmen', exact: true }).click();
    await expect.poll(() => bodies.length).toBeGreaterThan(sent);
    expect(bodies.at(-1).patient.history).toEqual([
      { vaccine: 'pneumococcal', date: '2024-10-21', product: 'PCV13', source: 'booklet', confirmed: true },
    ]);
  });

  test('the check card: another vaccine clears the printed product, a typed type is sent', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/meta', (r) => r.fulfill({ json: META8 }));
    await page.route('**/api/booklet/read', (r) => r.fulfill({ json: BOOKLET }));
    await askExample(page);
    await page.getByRole('region', { name: 'Impfausweis' }).locator('input[name="counter-scans"]').setInputFiles(SCAN);
    const card = page.getByRole('complementary');
    const product = card.getByLabel('Produkt im Ausweis');
    await expect(product).toHaveValue('Encepur');
    await card.getByLabel('Impfung laut Ausweis').selectOption('pneumococcal');
    await expect(product).toHaveValue('');
    await expect(card.getByText(/Bei Pneumokokken entscheidet der Impfstofftyp/)).toBeVisible();
    await product.fill('PCV20');
    // the card with its product field and hint stays inside the screen, phone included
    await noHorizontalScroll(page, 'check card with the product field');
    // the card itself (the answers behind it are dimmed while an entry waits, which is checked elsewhere), once the
    // rail has faded in: mid-fade its white text is measured against a lighter blue
    await page.locator('.cx-rail').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const axe = await new AxeBuilder({ page }).include('.cx-check').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    await card.getByRole('button', { name: '14.06.2019' }).click();
    await expect
      .poll(() => bodies.at(-1)?.patient.history?.find((h: any) => h.date === '2019-06-14'))
      .toEqual({ vaccine: 'pneumococcal', date: '2019-06-14', product: 'PCV20', source: 'booklet', confirmed: true });
  });
});

test.describe('a last-dose date the engine refuses (I1)', () => {
  /** The question and the refusal as the engine-rules backend gives them (age 40, Bern, record at hand). */
  const QUESTION_I1 = {
    field: 'last_dose.dtp_booster',
    text: 'Wann war die letzte Tetanusimpfung (dT, dTpa)? Datum aus dem Impfausweis.',
    input: 'date',
    options: [{ value: 'unknown', label: 'Datum unbekannt (Impfstatus unbekannt)' }],
    changes: ['dtp_booster.coverage.from_2027_01_01', 'dtp_booster.coverage.today', 'dtp_booster.pharmacy', 'dtp_booster.recommended'],
  };
  const refusal = (date: string) => ({
    error: {
      code: 'invalid_input',
      message: `The dose on ${date} is dated before birth (the earliest birth date age_years allows: 1985-12-06). Check the date.`,
      field: 'patient.history[0].date',
    },
  });

  async function setup(page: Page, refuse: (date: string) => boolean) {
    const bodies = await mockApi(page);
    await page.route('**/api/meta', (r) => r.fulfill({ json: META8 }));
    await page.route('**/api/decide', (r) => {
      const body = r.request().postDataJSON();
      bodies.push(body);
      const dt = (body.patient?.history ?? []).filter((h: any) => h.vaccine === 'dtp_booster');
      if (dt.some((h: any) => refuse(h.date))) return r.fulfill({ status: 422, json: refusal(dt[0].date) });
      const d = structuredClone(DECIDE);
      d.question = dt.length || body.patient?.vaccination_record_available === false ? null : QUESTION_I1;
      return r.fulfill({ json: d });
    });
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de', recognised: true, missing: [], answer: '',
          read: { language: 'de', vaccines: ['dtp_booster'], out_of_scope: [], open: [], recognised: true,
            patient: { canton: 'BE', age_years: 40, vaccination_record_available: true, dt_basic_complete: true },
            evidence: { age_years: 'bin 40', canton: 'Bern' } },
          decision: { ...structuredClone(DECIDE), question: QUESTION_I1 },
        },
      }),
    );
    await askExample(page, 'Ich bin 40, wohne in Bern, Impfausweis dabei. Tetanus-Auffrischung?');
    return bodies;
  }

  test('a date before the earliest birth year the age allows is named and not sent', async ({ page }) => {
    // age 40 on 5 Dec 2026: born 6 Dec 1985 at the earliest; a stated dose is refused only from an earlier year
    const bodies = await setup(page, () => false);
    const rail = page.getByRole('complementary');
    const date = rail.locator('input[type="date"]');
    await expect(date).toHaveAttribute('min', '1985-01-01');
    // the preview of the option "unknown" is the one request the question sends by itself; counted once it is in
    await expect.poll(() => bodies.some((b) => b.patient?.vaccination_record_available === false)).toBe(true);
    const sent = bodies.length;
    await date.fill('1975-01-01');
    await expect(rail.getByText('Das Datum liegt vor der Geburt; frühestens 01.01.1985.')).toBeVisible();
    await expect(rail.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
    await date.fill('1984-12-31');
    await expect(rail.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
    await date.fill('1985-01-01');
    await expect(rail.getByRole('button', { name: 'Übernehmen' })).toBeEnabled();
    expect(bodies.length).toBe(sent);
  });

  test('after a refusal, the next answer replaces the refused date', async ({ page }) => {
    // the engine refuses a date the field allows (here 1990-01-01): the answer is given again on the same question
    const bodies = await setup(page, (d) => d === '1990-01-01');
    const rail = page.getByRole('complementary');
    await rail.locator('input[type="date"]').fill('1990-01-01');
    await rail.getByRole('button', { name: 'Übernehmen' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Diese Eingabe nimmt die Entscheidungslogik nicht an');
    await expect(alert).toContainText(/Bitte das Datum prüfen: .* vom 01\.01\.1990\./);
    await expect(rail.getByRole('heading', { name: /letzte Tetanusimpfung/ })).toBeVisible();

    await rail.locator('input[type="date"]').fill('2012-05-01');
    await rail.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(bodies.at(-1).patient.history).toEqual([
      { vaccine: 'dtp_booster', date: '2012-05-01', source: 'patient', confirmed: true },
    ]);
  });

  test('after a refusal, "unknown" drops the refused date too', async ({ page }) => {
    const bodies = await setup(page, (d) => d === '1990-01-01');
    const rail = page.getByRole('complementary');
    await rail.locator('input[type="date"]').fill('1990-01-01');
    await rail.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await rail.getByRole('button', { name: /^Datum unbekannt/ }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(bodies.at(-1).patient.history ?? []).toEqual([]);
    expect(bodies.at(-1).patient.vaccination_record_available).toBe(false);
  });
});

test.describe('the patient sheet names its sources in the patient language', () => {
  test('French: the plan and the RSV recommendation in French, no German title', async ({ page }) => {
    await mockApi(page);
    const rsvCite = {
      doc_id: 'D05',
      title: 'Empfehlungen zur Impfung und Immunisierung gegen RSV, Update 2026 (BAG-Bulletin 2026)',
      version: 'publiziert 29.09.2026',
      page: 4,
      section: null,
      quote: 'x',
      url: null,
    };
    const withRsv = () => {
      const d = structuredClone(DECIDE);
      d.vaccines[1].recommended.citations = [rsvCite];
      return d;
    };
    await page.route('**/api/decide', (r) => r.fulfill({ json: { ...withRsv(), language: r.request().postDataJSON().language } }));
    await askExample(page);
    await page.getByRole('button', { name: 'Für die Person (Deutsch)', exact: true }).click();
    const dialog = page.locator('dialog.cx-ps-dialog');
    // German: the document as the engine cites it (the contract example gives the version as 'Februar 2026')
    await expect(dialog.getByText('Quelle: Schweizerischer Impfplan 2026, Februar 2026, S. 25')).toBeVisible();
    await dialog.getByRole('button', { name: 'FR', exact: true }).click();
    const fr = page.getByRole('dialog', { name: 'Votre résumé de vaccination' });
    await expect(fr.getByText('Source : Plan de vaccination suisse 2026 (OFSP/CFV), état : février 2026, p. 25')).toBeVisible();
    await expect(fr.getByText(/^Source : Recommandations de l’OFSP et de la CFV .*VRS.*en allemand, p\. 4$/)).toBeVisible();
    const text = await fr.innerText();
    expect(text).not.toMatch(/\b(Impfung|Impfplan|Empfehlungen|publiziert|Stand|Schweizerischer)\b/);
  });
});

test.describe('the engine answer beside its verdicts', () => {
  const AFTERCARE =
    'Was nach der Impfung gilt (zum Beispiel Sport, Alkohol, Nebenwirkungen), steht nicht in den Daten dieses Werkzeugs: die Fachinformation des Impfstoffs prüfen oder die Ärztin oder den Arzt fragen.';
  const LIECHTENSTEIN =
    'Liechtenstein steht nicht in der Kantonstabelle; sie deckt die 26 Schweizer Kantone ab. Für eine Apotheke in der Schweiz den Kanton der Apotheke angeben.';

  test('an after-care line beside a verdict is shown with the verdicts', async ({ page }) => {
    await mockApi(page);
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
            patient: { canton: 'ZH', age_years: 55 },
            evidence: { age_years: 'bin 55', canton: 'Zürich' },
            open: [],
            recognised: ['age_years', 'canton'],
            off_topic: { kind: 'aftercare', words: 'danach Sport', only: false },
          },
          decision: DECIDE,
          answer: `Verdict lines\n${AFTERCARE}`,
          notes: [AFTERCARE],
        },
      }),
    );
    await askExample(page);
    const notes = page.getByRole('region', { name: 'Zur Frage ausserdem' });
    await expect(notes).toContainText(AFTERCARE);
    await expect(page.locator('.cx-vx').first()).toBeVisible();
    await expect(page.getByText('Verdict lines')).toHaveCount(0);
  });

  test('a vaccine outside the eight beside a verdict is named once, in the engine lines', async ({ page }) => {
    const HPV = 'HPV: im Schweizerischen Impfplan 2026 nachschlagen (Kapitel 1.4 b, Seite 14).';
    await mockApi(page);
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de',
          recognised: true,
          missing: [],
          read: {
            language: 'de',
            vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
            out_of_scope: [{ vaccine: 'hpv', words: 'HPV', pointer: { kind: 'plan', citations: [] } }],
            patient: { canton: 'ZH', age_years: 55 },
            evidence: { age_years: 'bin 55', canton: 'Zürich' },
            open: [],
            recognised: ['age_years', 'canton'],
          },
          decision: DECIDE,
          answer: `Verdict lines\n${HPV}`,
          notes: [HPV],
        },
      }),
    );
    await askExample(page);
    await expect(page.getByRole('region', { name: 'Zur Frage ausserdem' })).toContainText(HPV);
    await expect(page.getByText(/^Nicht im Umfang/)).toHaveCount(0);
  });

  test('Liechtenstein without a Swiss canton: the answer stays and the canton is asked beside it', async ({ page }) => {
    const bodies = await mockApi(page);
    await page.route('**/api/ask', (r) =>
      r.fulfill({
        json: {
          language: 'de',
          recognised: true,
          missing: [],
          read: {
            language: 'de',
            vaccines: ['influenza'],
            out_of_scope: [],
            patient: { age_years: 70, sex: 'male' },
            evidence: { age_years: '70-jähriger' },
            open: [],
            recognised: ['age_years'],
            outside_switzerland: 'Vaduz, Liechtenstein',
          },
          decision: null,
          answer: LIECHTENSTEIN,
        },
      }),
    );
    await openCounter(page);
    await page
      .getByRole('textbox', { name: 'Was fragt die Person?' })
      .fill('70-jähriger Mann aus Vaduz, Liechtenstein, Grippe?');
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByText(LIECHTENSTEIN)).toBeVisible();
    await expect(page.getByText('Die Frage nennt nichts, was dieses Werkzeug beurteilt', { exact: false })).toHaveCount(
      0,
    );
    await page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' }).selectOption('ZH');
    await expect.poll(() => bodies.at(-1)?.patient.canton).toBe('ZH');
    await expect(page.locator('.cx-vx').first()).toBeVisible();
  });
});
