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
    await expect(page.getByText('Seite 1 von 1 wird gelesen, lokal auf diesem Gerät.')).toBeVisible();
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
