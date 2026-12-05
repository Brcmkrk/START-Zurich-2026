/// <reference lib="dom" />
/**
 * Layout fit of the counter screen at every desktop width, on the case that broke it: all eight vaccines and a
 * question whose options are long single words ("immunosuppression"). Fails when a verdict word runs past its column,
 * a vaccine column is cut by the edge of the sheet, or an option's label runs under its "changes N answers" badge.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const DECIDE = JSON.parse(
  readFileSync(new URL('../../contracts/examples/decide.success.json', import.meta.url), 'utf8'),
);
const EIGHT: [string, string][] = [
  ['influenza', 'Influenza'],
  ['covid19', 'COVID-19'],
  ['herpes_zoster', 'Herpes zoster (shingles)'],
  ['pneumococcal', 'Pneumococcal'],
  ['rsv', 'RSV'],
  ['dtp_booster', 'Diphtheria-tetanus(-pertussis) booster'],
  ['tbe', 'Tick-borne encephalitis (TBE)'],
  ['menc', 'Meningococcal'],
];

function decide(count: number, language: string, answered: boolean) {
  const d = structuredClone(DECIDE);
  d.language = language;
  const base = d.vaccines[0];
  d.vaccines = EIGHT.slice(0, count).map(([id, label]) => ({
    ...structuredClone(base),
    vaccine: id,
    label,
    recommended: {
      ...base.recommended,
      value: answered ? 'not_recommended' : 'recommended',
    },
  }));
  d.question.options = [
    { value: 'none', label: 'None of these' },
    {
      value: 'a',
      label: 'Intensive immunosuppression (prednisone > 20 mg/day, CAR-T, combinations)',
    },
    { value: 'b', label: 'HIV with CD4 < 200/µL' },
    // the engine's own wording: its first word is the widest unbreakable run on a phone
    {
      value: 'e',
      label: 'Immunosuppressive therapy (e.g. methotrexate, biologics, steroids)',
    },
    { value: 'c', label: 'Severe inborn immunodeficiency (e.g. CVID)' },
    {
      value: 'd',
      label: 'Heart failure NYHA II–IV with NT-proBNP > 125 pg/mL, or cardiomyopathy',
    },
  ];
  return d;
}

async function mock(page: Page, count: number) {
  await page.route('**/api/meta', (r) =>
    r.fulfill({
      json: {
        today: DECIDE.today,
        cantons: [{ code: 'ZH', name: 'Zürich' }],
        vaccines: EIGHT.map(([id, label]) => ({
          id,
          label: { de: label, fr: label, en: label },
        })),
        conditions: [],
        languages: ['de', 'fr', 'en'],
        sources: [],
      },
    }),
  );
  await page.route('**/api/ask', (r) =>
    r.fulfill({
      json: {
        language: 'de',
        recognised: true,
        missing: [],
        read: {
          language: 'de',
          vaccines: EIGHT.slice(0, count).map(([id]) => id),
          out_of_scope: [],
          patient: { canton: 'ZH', age_years: 70 },
          evidence: { age_years: '70', canton: 'Zürich' },
          open: [],
          recognised: ['age_years', 'canton'],
        },
        decision: decide(count, 'de', false),
      },
    }),
  );
  await page.route('**/api/decide', (r) => {
    const body = r.request().postDataJSON();
    const v = body.patient?.immunodeficiency;
    return r.fulfill({
      json: decide(count, body.language, v != null && v !== 'none'),
    });
  });
}

/** What the eye would see as broken, at the current scroll position. */
async function misfits(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const rects = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return Array.from(range.getClientRects());
    };
    Array.from(document.querySelectorAll('.cx-answer-word')).forEach((w) => {
      const cell = w.closest('.cx-cell');
      if (!cell) return;
      const c = cell.getBoundingClientRect();
      for (const r of rects(w))
        if (r.right > c.right + 1)
          out.push(`verdict "${w.textContent}" runs ${Math.round(r.right - c.right)} px past its column`);
    });
    const wrap = document.querySelector('.cx-sheet-wrap');
    const labels = document.querySelector('.cx-labels');
    if (wrap && labels) {
      const w = wrap.getBoundingClientRect();
      const left = labels.getBoundingClientRect().right;
      Array.from(document.querySelectorAll('.cx-vx')).forEach((col) => {
        const r = col.getBoundingClientRect();
        const seen = Math.min(r.right, w.right) - Math.max(r.left, left);
        if (seen > 2 && seen < r.width - 2)
          out.push(
            `column "${col.querySelector('h3')?.textContent}" is cut (${Math.round(seen)} of ${Math.round(r.width)} px shown)`,
          );
      });
    }
    Array.from(document.querySelectorAll('.cx-opt')).forEach((o) => {
      const n = o.querySelector('.cx-opt-n');
      const box = o.getBoundingClientRect();
      Array.from(o.querySelectorAll('.cx-opt-main, .cx-opt-detail')).forEach((t) => {
        for (const r of rects(t)) {
          if (n && n.textContent) {
            const b = n.getBoundingClientRect();
            if (r.right > b.left + 1 && r.left < b.right && r.top < b.bottom && r.bottom > b.top)
              out.push(`option "${t.textContent}" runs under its badge`);
          }
          if (r.right > box.right + 1) out.push(`option "${t.textContent}" runs past the option`);
        }
      });
    });
    return Array.from(new Set(out));
  });
}

/** The page height over 20 frames, as distinct values: more than one means the layout keeps moving. */
async function heights(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      seen.add(document.documentElement.scrollHeight);
    }
    return Array.from(seen);
  });
}

async function open(page: Page, count: number, lang: string) {
  await mock(page, count);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill('Frau, 70, ZH, was kann sie bekommen?');
  await page.getByRole('button', { name: 'Beurteilen' }).click();
  await expect(page.locator('.cx-answer').first()).toBeVisible();
  if (lang !== 'DE') await page.getByRole('button', { name: new RegExp(`^${lang},`) }).click();
  // the badges load after the table: wait until an option shows how many answers it changes
  await expect(page.locator('.cx-opt-n').nth(1)).toContainText(/\d/);
}

test.describe('counter layout fit', () => {
  test.skip(() => test.info().project.name === 'phone', 'desktop widths; the phone stacks one block per vaccine');

  for (const count of [2, 3, 8]) {
    for (const lang of ['DE', 'FR', 'EN']) {
      test(`${count} vaccines, ${lang}: verdicts, columns and options fit at every desktop width`, async ({ page }) => {
        await open(page, count, lang);
        const found: string[] = [];
        for (const width of [1024, 1180, 1216, 1280, 1366, 1440, 1536, 1680, 1800, 1920, 2200, 2560]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(200);
          for (const m of await misfits(page)) found.push(`${width}px: ${m}`);
          const h = await heights(page);
          if (h.length > 1) found.push(`${width}px: the page height keeps changing (${h.join(', ')})`);
        }
        expect(found).toEqual([]);
      });
    }
  }

  test('8 vaccines: the vaccine row names all of them and jumps to a column out of view', async ({ page }) => {
    await open(page, 8, 'EN');
    const nav = page.getByRole('navigation', { name: /All 8 vaccines/ });
    await expect(nav.getByRole('button')).toHaveCount(8);
    const tbe = page.locator('.cx-vx[data-vaccine="tbe"]');
    await nav.getByRole('button', { name: /Tick-borne/ }).click();
    await expect(nav.getByRole('button', { name: /Tick-borne/ })).toHaveAttribute('aria-current', 'true');
    // the jump scrolls smoothly: wait until the column has come to rest wholly in view
    await expect
      .poll(() =>
        tbe.evaluate((col) => {
          const w = col.closest('.cx-sheet-wrap')!.getBoundingClientRect();
          const left = document.querySelector('.cx-labels')!.getBoundingClientRect().right;
          const r = col.getBoundingClientRect();
          return r.left >= left - 2 && r.right <= w.right + 2;
        }),
      )
      .toBe(true);
    await expect.poll(() => misfits(page)).toEqual([]);
  });
  test('scrollbars: thin, in the screen colours, and the option list shades only the edge with more beyond it', async ({
    page,
  }) => {
    await open(page, 8, 'EN');
    await page.setViewportSize({ width: 1440, height: 420 });
    const opts = page.locator('.cx-q .cx-opts');
    await expect.poll(() => opts.evaluate((o) => o.scrollHeight > o.clientHeight)).toBe(true);
    const look = await opts.evaluate((o) => {
      const wrap = document.querySelector('.cx-sheet-wrap')!;
      const s = getComputedStyle(o);
      return {
        list: s.scrollbarColor,
        listWidth: s.scrollbarWidth,
        gutter: (o as HTMLElement).offsetWidth - o.clientWidth,
        sheet: getComputedStyle(wrap).scrollbarColor,
        sheetWidth: getComputedStyle(wrap).scrollbarWidth,
      };
    });
    // the track of the option list is transparent, so the blue panel shows through: no grey notch
    expect(look.list).toBe('rgba(255, 255, 255, 0.75) rgba(0, 0, 0, 0)');
    expect(look.listWidth).toBe('thin');
    expect(look.gutter).toBeLessThanOrEqual(12);
    expect(look.sheet).toBe('rgb(107, 112, 121) rgb(227, 228, 230)');
    expect(look.sheetWidth).toBe('thin');
    const shade = (pseudo: string) => opts.evaluate((o, p) => getComputedStyle(o, p).opacity, pseudo);
    await expect.poll(() => shade('::before')).toBe('0');
    await expect.poll(() => shade('::after')).toBe('1');
    await opts.evaluate((o) => (o.scrollTop = o.scrollHeight));
    await expect.poll(() => shade('::before')).toBe('1');
    await expect.poll(() => shade('::after')).toBe('0');
  });
});

test.describe('counter layout while the pointer rests on an option', () => {
  for (const [width, lang] of [
    [360, 'FR'],
    [390, 'DE'],
    [1024, 'EN'],
  ] as const) {
    test(`${width}px, ${lang}: a pointer resting on an option does not set the page moving`, async ({ page }) => {
      await open(page, 2, lang);
      await page.setViewportSize({ width, height: 844 });
      // The question stacks above the answers here. With the top of the question scrolled away, a hint that grew the
      // question would push the answers down; scroll anchoring then moves the page, and a pointer near the bottom of
      // the last option would fall off it, hide the hint, and start again: the page moved every frame.
      const last = page.locator('.cx-q .cx-opt').last();
      for (const edge of [2, 6, 12]) {
        await last.evaluate((o) => {
          o.scrollIntoView({ block: 'center' });
          window.scrollBy(0, (document.querySelector('.cx-rail') as HTMLElement).getBoundingClientRect().top + 120);
        });
        const box = (await last.boundingBox())!;
        // the mouse only: hover() would scroll the option into view again
        await page.mouse.move(box.x + box.width / 2, box.y + box.height - edge);
        expect(await heights(page), `${edge} px above the option's bottom edge`).toHaveLength(1);
        await page.mouse.move(0, 0);
      }
    });
  }
});

test.describe('counter layout fit on a phone', () => {
  test.skip(() => test.info().project.name !== 'phone', 'phone width only');
  for (const lang of ['DE', 'FR', 'EN']) {
    test(`${lang}: long options keep the page at the screen width, labels clear of their badges`, async ({ page }) => {
      await open(page, 8, lang);
      for (const width of [360, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
          .toBe(0);
        expect(await misfits(page), `${width}px`).toEqual([]);
        expect(await heights(page), `${width}px: the layout settles`).toHaveLength(1);
      }
    });
  }
});
