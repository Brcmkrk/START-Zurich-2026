/// <reference lib="dom" />
/**
 * A French-speaking pharmacist reads the French plan passage behind each answer, the results header names the data
 * date of the hashed rules_version, and the footer names the rules version and the start-up source check. /api/** is
 * answered with real engine answers recorded on task/sources-version (src/features/results/fixtures/recorded,
 * sources-local.*; README there, "Later edits").
 *
 * Build first (playwright.config.ts serves the production build):   npm run build && npx playwright test
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  ERROR,
  apiPath,
  escapeRe,
  expandRow,
  fillMinimal,
  longDate,
  openForm,
  pickVaccine,
  recorded,
  resultCard,
  resultsArea,
  submit,
  switchLanguage,
  tr,
  type RecordedCitation,
  type RecordedDecision,
} from './support';

type LocalCitation = RecordedCitation & {
  quote_local?: string;
  page_local?: number;
  doc_local?: { doc_id: string; title: string; version: string; url?: string };
};

const DE = recorded('sources-local.de.decision.json');
const FR = recorded('sources-local.fr.decision.json');
const META = {
  ...recorded<Record<string, unknown>>('meta.json'),
  rules_version: FR.rules_version,
  dataset_date: '2026-12-02',
  source_check: { status: 'ok', extractor: 'pypdf', checked: 148, unchecked: 0, changed: [] },
};
const flu = (d: RecordedDecision) => d.vaccines.find((v) => v.vaccine === 'influenza')!;
const FLU_DE = flu(DE).recommended.citations[0] as LocalCitation;
const FLU_FR = flu(FR).recommended.citations[0] as LocalCitation;
const QUESTION = 'Guten Tag, ich bin 70 und wohne in Zürich. Kann ich heute die Grippe- und die Gürtelrose-Impfung haben?';

/** The engine: German or French by the request's language, /api/ask answers with the German decision. */
async function engine(page: Page) {
  await page.route('**/api/**', async (route) => {
    switch (apiPath(route)) {
      case '/api/meta':
        return route.fulfill({ json: META });
      case '/api/decide': {
        const body = route.request().postDataJSON() as Record<string, any>;
        return route.fulfill({ json: body.language === 'fr' ? FR : DE });
      }
      case '/api/ask':
        return route.fulfill({
          json: {
            language: 'de',
            recognised: true,
            missing: [],
            read: {
              language: 'de',
              vaccines: ['influenza', 'herpes_zoster'],
              out_of_scope: [],
              patient: { canton: 'ZH', age_years: 70 },
              evidence: { age_years: 'bin 70', canton: 'Zürich' },
              open: [],
              recognised: ['age_years', 'canton'],
            },
            decision: DE,
          },
        });
      default:
        return route.fulfill({ status: 404, json: ERROR });
    }
  });
}

test.describe('sources in the answer language, data date and rules version', () => {
  test('counter in French: the source sheet leads with the French plan passage, the German original stays folded', async ({
    page,
  }) => {
    expect(FLU_FR.quote_local).toBeTruthy();
    await engine(page);
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Was fragt die Person?' }).fill(QUESTION);
    await page.getByRole('button', { name: 'Beurteilen' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('wohne in');
    // German first: the German passage, no fold
    await page.locator('[data-key="influenza.recommended"] .cx-answer').click();
    let dialog = page.getByRole('dialog');
    await expect(dialog.locator('blockquote[lang="de"]').first()).toHaveText(FLU_DE.quote);
    await expect(dialog.locator('details.cx-cite-orig')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    const french = page.waitForResponse((r) => r.url().endsWith('/api/decide') && r.request().postDataJSON()?.language === 'fr');
    await page.getByRole('button', { name: /^FR,/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CH');
    await french;
    await expect(page.locator('[data-key="influenza.recommended"]')).toContainText(flu(FR).recommended.reason);
    await page.locator('[data-key="influenza.recommended"] .cx-answer').click();
    dialog = page.getByRole('dialog');
    const card = dialog.locator('.cx-cite-card').first();
    await expect(card.locator('.cx-cite-title')).toHaveText(FLU_FR.doc_local!.title);
    await expect(card.locator('.cx-cite-meta').first()).toContainText(`${FLU_FR.doc_local!.version} · p. ${FLU_FR.page_local}`);
    await expect(card.locator('blockquote[lang="fr"]')).toHaveText(FLU_FR.quote_local!);
    await expect(card.getByRole('link', { name: 'Ouvrir le document original' })).toHaveAttribute('href', FLU_FR.doc_local!.url!);
    // the German original, one click away
    const fold = card.locator('details.cx-cite-orig');
    await expect(fold.locator('blockquote[lang="de"]')).toBeHidden();
    await fold.getByText('Même passage dans l’édition allemande', { exact: true }).click();
    await expect(fold.locator('blockquote[lang="de"]')).toHaveText(FLU_FR.quote);
    // accessibility of the sheet with the fold open and of the footer line (WCAG 2.2 AA, serious or critical)
    await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    await page.keyboard.press('Escape');

    // the patient sheet in French names the French plan, its version and page
    await page.getByRole('button', { name: 'Pour la personne (allemand)', exact: true }).click();
    await page.locator('dialog.cx-ps-dialog').getByRole('button', { name: 'FR', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Votre résumé de vaccination' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.ps-src').first()).toContainText(
      `Source : ${FLU_FR.doc_local!.title} (OFSP/CFV), état : février 2026, p. ${FLU_FR.page_local}`,
    );
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    // footer: the rules version the engine reports, and that every cited passage was found at start
    await expect(page.getByTestId('rules-version')).toHaveText(
      `Version des règles : ${FR.rules_version} · Sources vérifiées au démarrage : les 148 passages trouvés`,
    );
  });

  test('form in French: the header shows the data date and the sources drawer shows the French passage', async ({ page }) => {
    await engine(page);
    await openForm(page);
    await switchLanguage(page, 'fr-CH');
    await fillMinimal(page, 'fr-CH', { canton: 'ZH', ageYears: '70' });
    for (const v of ['influenza', 'herpes_zoster']) await pickVaccine(page, 'fr-CH', v);
    await submit(page, 'fr-CH');
    const card = resultCard(page, flu(FR).label!);
    await expect(card).toBeVisible();

    // the data date row: the date of the hashed rules_version, never "Non indiqué"
    const area = resultsArea(page);
    const row = area.locator('dt', { hasText: tr('fr-CH', 'results.header.datasetDate') }).locator('xpath=following-sibling::dd[1]');
    await expect(row).toHaveText(longDate('fr-CH', '2026-12-02'));
    await expect(area.getByText(FR.rules_version, { exact: true })).toBeVisible();

    await expandRow(card);
    await card
      .getByRole('button', { name: new RegExp(`${escapeRe(`: ${tr('fr-CH', 'results.dimension.recommendation')}`)}$`) })
      .click();
    const drawer = page.getByRole('dialog', { name: tr('fr-CH', 'results.drawerTitle', { vaccine: flu(FR).label! }) });
    await expect(drawer).toBeVisible();
    const item = drawer.getByRole('article', { name: `D01: ${FLU_FR.doc_local!.title}` }).first();
    await expect(item.locator('blockquote[lang="fr"]')).toHaveText(FLU_FR.quote_local!);
    await expect(item).toContainText(`${tr('fr-CH', 'evidence.field.version')}: ${FLU_FR.doc_local!.version}`);
    await expect(item.getByRole('link', { name: new RegExp(escapeRe(tr('fr-CH', 'evidence.openSource'))) })).toHaveAttribute(
      'href',
      FLU_FR.doc_local!.url!,
    );
    await item.getByText(tr('fr-CH', 'evidence.otherEdition'), { exact: true }).click();
    await expect(item.locator('blockquote[lang="de"]')).toHaveText(FLU_FR.quote);
  });
});
