/// <reference lib="dom" />
/**
 * Probe (lens: interaction) for the pharmacy canton: keyboard use, focus after the tap, axe WCAG 2.2 AA on the
 * canton card, FR and EN labels, phone layout, and the remember checkbox.
 */
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const DECIDE = JSON.parse(
  readFileSync(new URL('../../contracts/examples/decide.success.json', import.meta.url), 'utf8'),
);
const KEY = 'vaxguide.pharmacyCanton';
const META = {
  today: DECIDE.today,
  cantons: [
    { code: 'AG', name: 'Aargau' },
    { code: 'AR', name: 'Appenzell Ausserrhoden' },
    { code: 'AI', name: 'Appenzell Innerrhoden' },
    { code: 'ZH', name: 'Zürich' },
  ],
  vaccines: DECIDE.vaccines.map((v: any) => ({ id: v.vaccine, label: { de: v.label, fr: v.label, en: v.label } })),
  conditions: [],
  languages: ['de', 'fr', 'en'],
  sources: [],
};

async function mock(
  page: Page,
  opts: { canton?: string | null; lang?: 'de' | 'fr' | 'en'; metaDelay?: Promise<void> } = {},
) {
  const canton = opts.canton ?? null;
  const lang = opts.lang ?? 'de';
  const decided: any[] = [];
  await page.route('**/api/meta', async (r) => {
    if (opts.metaDelay) await opts.metaDelay;
    await r.fulfill({ json: META });
  });
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: lang,
        recognised: true,
        missing: canton ? [] : ['canton'],
        read: {
          language: lang,
          vaccines: DECIDE.vaccines.map((v: any) => v.vaccine),
          out_of_scope: [],
          patient: canton ? { canton, age_years: 67 } : { age_years: 67 },
          evidence: canton ? { age_years: '67', canton } : { age_years: '67' },
          open: [],
          recognised: canton ? ['age_years', 'canton'] : ['age_years'],
        },
        decision: canton ? { ...DECIDE, language: lang } : null,
        ...(canton ? {} : { answer: 'Bitte noch angeben: Kanton.' }),
      },
    }),
  );
  await page.route('**/api/decide', (r) => {
    decided.push(r.request().postDataJSON());
    return r.fulfill({ json: { ...DECIDE, language: lang } });
  });
  return decided;
}

async function ask(page: Page, text = 'Frau, 67, Grippe und Gürtelrose') {
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(text);
  await page.getByRole('button', { name: 'Beurteilen' }).click();
  // the case view takes focus to its heading when the view transition ends; wait for that before acting
  await page.waitForFunction(() => {
    const a = document.activeElement;
    return !!a && a !== document.body && a.tagName === 'H1';
  });
}

const card = (page: Page) => page.locator('section.cx-q[data-tone="open"]');
const cantonQuestion = (page: Page) => page.getByRole('combobox', { name: 'In welchem Kanton wird geimpft?' });
const homeButton = (page: Page) => page.getByRole('button', { name: 'Aargau (diese Apotheke)' });
const changeLink = (page: Page) => page.getByRole('button', { name: 'Kanton der Apotheke ändern' });
const rememberBox = (page: Page) => page.getByRole('checkbox', { name: 'Als Kanton dieser Apotheke merken' });
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);

async function seed(page: Page, value: string | null) {
  await page.goto('/');
  await page.evaluate(([k, v]) => (v ? localStorage.setItem(k!, v) : localStorage.removeItem(k!)), [KEY, value]);
  await page.reload();
}

async function settle(page: Page) {
  // the card slides in; contrast and box checks need the end state
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
}

async function axeCard(page: Page, where: string) {
  await settle(page);
  const r = await new AxeBuilder({ page })
    .include('section.cx-q')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const severe = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    where,
  ).toEqual([]);
}

async function activeInfo(page: Page) {
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return {
      tag: a?.tagName ?? null,
      text: (a?.textContent ?? '').trim().slice(0, 60),
      inCard: !!a?.closest('section.cx-q'),
      isBody: a === document.body || a == null,
    };
  });
}

async function tabUntil(page: Page, pred: () => Promise<boolean>, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await pred()) return true;
    await page.keyboard.press('Tab');
  }
  return pred();
}

test.describe('pharmacy canton: keyboard, focus, labels and layout', () => {
  test('canary: the served build has the button', async ({ page }) => {
    await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await expect(homeButton(page)).toBeVisible();
  });

  test('keyboard: Tab reaches the button; Enter sends AG; nothing is sent before', async ({ page }) => {
    const decided = await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    await settle(page);
    // pressing Enter or Space on whatever has focus after the ask must not pick the stored canton
    const before = await activeInfo(page);
    expect(before.text.includes('diese Apotheke'), `focus after ask lands on ${JSON.stringify(before)}`).toBe(false);
    expect(decided.length).toBe(0);
    const reached = await tabUntil(
      page,
      async () => await homeButton(page).evaluate((e) => e === document.activeElement),
    );
    expect(reached).toBe(true);
    expect(decided.length).toBe(0);
    await expect(cantonQuestion(page)).toBeVisible();
    // focus is visible on the button
    const outline = await homeButton(page).evaluate((e) => {
      const s = getComputedStyle(e);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(outline.style !== 'none' && outline.width > 0, JSON.stringify(outline)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(cantonQuestion(page)).toHaveCount(0);
    expect(decided.at(-1).patient.canton).toBe('AG');
  });

  test('keyboard: Space on the button sends AG', async ({ page }) => {
    const decided = await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await homeButton(page).focus();
    await page.keyboard.press('Space');
    await expect(cantonQuestion(page)).toHaveCount(0);
    expect(decided.at(-1).patient.canton).toBe('AG');
  });

  test('tab order: button, change link, select', async ({ page }) => {
    await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await homeButton(page).focus();
    await page.keyboard.press('Tab');
    expect((await activeInfo(page)).text).toBe('Kanton der Apotheke ändern');
    await page.keyboard.press('Tab');
    expect((await activeInfo(page)).tag).toBe('SELECT');
  });

  test('focus after the tap on the button stays in the case, not on body', async ({ page }) => {
    await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await homeButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(cantonQuestion(page)).toHaveCount(0);
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    const a = await activeInfo(page);
    expect(a.isBody, `focus after the tap: ${JSON.stringify(a)}`).toBe(false);
  });

  test('focus after a select pick stays at the question', async ({ page }) => {
    await mock(page);
    await seed(page, null);
    await ask(page);
    await cantonQuestion(page).focus();
    await cantonQuestion(page).selectOption('ZH');
    await expect(cantonQuestion(page)).toHaveCount(0);
    await expect(page.locator('.cx-answer').first()).toBeVisible();
    await settle(page);
    const a = await activeInfo(page);
    expect(a.isBody, `focus after the select pick: ${JSON.stringify(a)}`).toBe(false);
  });

  test('focus after the change link stays in the canton card', async ({ page }) => {
    await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await changeLink(page).focus();
    await page.keyboard.press('Enter');
    await expect(homeButton(page)).toHaveCount(0);
    await expect(rememberBox(page)).toBeVisible();
    await settle(page);
    const a = await activeInfo(page);
    expect(a.inCard, `focus after "change": ${JSON.stringify(a)}`).toBe(true);
  });

  test('keyboard: Space on the change link forgets the stored canton', async ({ page }) => {
    await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await changeLink(page).focus();
    await page.keyboard.press('Space');
    await expect(homeButton(page)).toHaveCount(0);
    expect(await stored(page)).toBeNull();
  });

  test('no stored canton: by keyboard, Tab from the select to the box commits nothing; tick, Shift+Tab, pick remembers', async ({
    page,
  }) => {
    const decided = await mock(page);
    await seed(page, null);
    await ask(page);
    await cantonQuestion(page).focus();
    await page.keyboard.press('Tab');
    await expect(rememberBox(page)).toBeFocused();
    expect(decided.length).toBe(0);
    await expect(cantonQuestion(page)).toBeVisible();
    await page.keyboard.press('Space');
    await expect(rememberBox(page)).toBeChecked();
    await page.keyboard.press('Shift+Tab');
    await expect(cantonQuestion(page)).toBeFocused();
    await cantonQuestion(page).selectOption('AG');
    await expect(cantonQuestion(page)).toHaveCount(0);
    expect(decided.at(-1).patient.canton).toBe('AG');
    expect(await stored(page)).toBe('AG');
  });

  test('keyboard: Space toggles the remember box', async ({ page }) => {
    await mock(page);
    await seed(page, null);
    await ask(page);
    await rememberBox(page).focus();
    await page.keyboard.press('Space');
    await expect(rememberBox(page)).toBeChecked();
    const outline = await rememberBox(page).evaluate((e) => {
      const s = getComputedStyle(e);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(outline.style !== 'none' && outline.width > 0, JSON.stringify(outline)).toBe(true);
  });

  test('select without the box: nothing stored, next case asks with no button', async ({ page }) => {
    const decided = await mock(page);
    await seed(page, null);
    await ask(page);
    await cantonQuestion(page).selectOption('ZH');
    await expect(cantonQuestion(page)).toHaveCount(0);
    expect(decided.at(-1).patient.canton).toBe('ZH');
    expect(await stored(page)).toBeNull();
    await page.getByRole('button', { name: 'Neuer Fall' }).first().click();
    await ask(page, 'Mann, 67, Grippe');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(page.locator('.cx-home')).toHaveCount(0);
  });

  test('select with the box: stored, next case asks and offers it', async ({ page }) => {
    const decided = await mock(page);
    await seed(page, null);
    await ask(page);
    await rememberBox(page).check();
    await cantonQuestion(page).selectOption('AR');
    await expect(cantonQuestion(page)).toHaveCount(0);
    expect(decided.at(-1).patient.canton).toBe('AR');
    expect(await stored(page)).toBe('AR');
    const n = decided.length;
    await page.getByRole('button', { name: 'Neuer Fall' }).first().click();
    await ask(page, 'Mann, 67, Grippe');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Appenzell Ausserrhoden (diese Apotheke)' })).toBeVisible();
    expect(decided.length).toBe(n);
  });

  test('stored AG, select ZH: the case gets ZH and the stored canton stays AG', async ({ page }) => {
    const decided = await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await expect(rememberBox(page)).toHaveCount(0);
    await cantonQuestion(page).selectOption('ZH');
    await expect(cantonQuestion(page)).toHaveCount(0);
    for (const b of decided) expect(b.patient.canton).toBe('ZH');
    expect(await stored(page)).toBe('AG');
  });

  test('change, then pick ZH without remembering: nothing stored, next case still asks, no button', async ({
    page,
  }) => {
    const decided = await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await changeLink(page).click();
    await expect(rememberBox(page)).not.toBeChecked();
    await cantonQuestion(page).selectOption('ZH');
    await expect(cantonQuestion(page)).toHaveCount(0);
    for (const b of decided) expect(b.patient.canton).toBe('ZH');
    expect(await stored(page)).toBeNull();
    const n = decided.length;
    await page.getByRole('button', { name: 'Neuer Fall' }).first().click();
    await ask(page, 'Mann, 67, Grippe');
    await expect(cantonQuestion(page)).toBeVisible();
    await expect(page.locator('.cx-home')).toHaveCount(0);
    expect(decided.length).toBe(n);
  });

  test('late meta: a remember tick made before the button appeared does not silently overwrite the stored canton', async ({
    page,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.goto('/');
    await page.evaluate((k) => localStorage.setItem(k, 'AG'), KEY);
    await mock(page, { metaDelay: gate });
    await page.reload();
    await ask(page);
    await expect(cantonQuestion(page)).toBeVisible();
    const boxShown = await rememberBox(page).isVisible();
    if (boxShown) await rememberBox(page).check();
    release();
    await expect(homeButton(page)).toBeVisible();
    await cantonQuestion(page).selectOption('ZH');
    await expect(cantonQuestion(page)).toHaveCount(0);
    // the box disappeared when the button appeared: the pick must not have changed the stored canton
    expect(await stored(page), `box was shown before meta: ${boxShown}`).toBe('AG');
  });

  for (const lang of ['de', 'fr', 'en'] as const) {
    test(`axe WCAG 2.2 AA on the canton card, ${lang}, with and without a stored canton`, async ({ page }) => {
      await mock(page);
      await seed(page, 'AG');
      await ask(page);
      if (lang !== 'de') await page.getByRole('button', { name: new RegExp(`^${lang.toUpperCase()},`) }).click();
      await expect(card(page).locator('.cx-home')).toBeVisible();
      await axeCard(page, `${lang} with button`);
      await card(page).locator('.cx-home .cx-link').click();
      await expect(card(page).locator('input[type=checkbox]')).toBeVisible();
      await axeCard(page, `${lang} with checkbox`);
    });
  }

  test('FR and EN labels of the button, link and checkbox', async ({ page }) => {
    await mock(page);
    await seed(page, 'AG');
    await ask(page);
    await page.getByRole('button', { name: /^FR,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CH');
    await expect(page.getByRole('combobox', { name: 'Dans quel canton la vaccination a-t-elle lieu ?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aargau (cette pharmacie)', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Changer le canton de la pharmacie', exact: true }).click();
    await expect(
      page.getByRole('checkbox', { name: 'Retenir comme canton de cette pharmacie', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: /^EN,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-CH');
    await expect(page.getByRole('combobox', { name: 'In which canton is the vaccination given?' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Remember as this pharmacy’s canton', exact: true })).toBeVisible();
  });

  test('EN labels with a stored canton', async ({ page }) => {
    await mock(page);
    await seed(page, 'AR');
    await ask(page);
    await page.getByRole('button', { name: /^EN,/ }).click();
    await expect(
      page.getByRole('button', { name: 'Appenzell Ausserrhoden (this pharmacy)', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change the pharmacy canton', exact: true })).toBeVisible();
  });

  for (const width of [0, 320]) {
    test(`layout ${width || 'project'} px: no sideways scroll, button, link, select and checkbox fit the card (FR, long name)`, async ({
      page,
    }) => {
      if (width) await page.setViewportSize({ width, height: 700 });
      await mock(page);
      await seed(page, 'AR');
      await ask(page);
      await page.getByRole('button', { name: /^FR,/ }).click();
      await expect(card(page).locator('.cx-home')).toBeVisible();
      await settle(page);
      const check = async (where: string) => {
        const r = await page.evaluate(() => {
          const sec = document.querySelector('section.cx-q')!.getBoundingClientRect();
          const out: string[] = [];
          for (const el of Array.from(
            document.querySelectorAll<HTMLElement>(
              'section.cx-q .cx-home button, section.cx-q select, section.cx-q .cx-remember',
            ),
          )) {
            const b = el.getBoundingClientRect();
            if (b.left < sec.left - 0.5 || b.right > sec.right + 0.5 || b.right > window.innerWidth + 0.5)
              out.push(
                `${el.tagName}.${el.className} [${b.left.toFixed(0)},${b.right.toFixed(0)}] card [${sec.left.toFixed(0)},${sec.right.toFixed(0)}] vw ${window.innerWidth}`,
              );
            if (el.scrollWidth > el.clientWidth + 1 && el.tagName === 'BUTTON')
              out.push(`${el.className} text overflows`);
          }
          window.scrollTo(400, window.scrollY);
          const x = window.scrollX;
          window.scrollTo(0, window.scrollY);
          return { out, x, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
        });
        expect(r.out, where).toEqual([]);
        expect(r.x, `${where}: page scrolls sideways (sw ${r.sw} cw ${r.cw})`).toBe(0);
      };
      await check('with button');
      // tap target size of the link (WCAG 2.5.8 needs 24 px)
      const linkBox = await card(page).locator('.cx-home .cx-link').boundingBox();
      expect(linkBox!.height, 'change link height').toBeGreaterThanOrEqual(24);
      await card(page).locator('.cx-home .cx-link').click();
      await expect(card(page).locator('.cx-remember')).toBeVisible();
      await check('with checkbox');
      // target size is left to axe (target-size, wcag22aa), which the axe probe runs
    });
  }
});
