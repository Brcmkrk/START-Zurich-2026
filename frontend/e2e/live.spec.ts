/// <reference lib="dom" />
/**
 * Live round trips against a real decision engine. Skipped unless LIVE_API=1, so CI and the normal e2e run never
 * need a backend. The production build is served by `vite preview`, whose /api proxy forwards to
 * VITE_API_PROXY_TARGET (default http://localhost:8000). The engine listens on IPv4 only, so name it explicitly:
 *
 *   npm run build
 *   LIVE_API=1 VITE_API_PROXY_TARGET=http://127.0.0.1:8000 npx playwright test e2e/live.spec.ts --project=desktop
 *
 * Nothing here is mocked: every assertion compares what the page shows with the engine's own response body.
 * The patient is fictional.
 */
import { expect, test, type Response } from '@playwright/test';
import {
  addManualRecord,
  escapeRe,
  expandRow,
  fillMinimal,
  formatDate,
  historyMode,
  pickVaccine,
  resultCard,
  resultsArea,
  step,
  submit,
  tr,
} from './support';

test.skip(process.env.LIVE_API !== '1', 'live engine checks run only with LIVE_API=1');
test.describe.configure({ mode: 'serial' });

const isDecide = (r: Response) => new URL(r.url()).pathname === '/api/decide' && r.request().method() === 'POST';

test.describe('live engine (LIVE_API=1)', () => {
  test.beforeAll(async ({ request }) => {
    const meta = await request.get('/api/meta');
    expect(meta.ok(), `GET /api/meta through the preview proxy answered ${meta.status()}`).toBe(true);
  });

  test('shingles, ZH, 66, one documented dose: the page shows exactly what the engine answered', async ({ page }) => {
    await page.goto('/');
    await fillMinimal(page, 'de-CH', { canton: 'ZH', ageYears: '66' });
    await pickVaccine(page, 'de-CH', 'herpes_zoster');
    await historyMode(page, 'de-CH', 'manual');
    await addManualRecord(page, 'de-CH', { category: 'herpes_zoster', precision: 'exact', date: '2026-10-15', name: 'HZ 1' });

    const answered = page.waitForResponse(isDecide);
    await submit(page, 'de-CH');
    const response = await answered;
    expect(response.status()).toBe(200);
    const decision = (await response.json()) as {
      decision_id: string;
      rules_version: string;
      vaccines: {
        vaccine: string;
        label?: string;
        status: string;
        next_due?: string | null;
        recommended: { value: string; citations: { quote: string }[] };
        pharmacy: { value: string };
      }[];
    };
    const sent = response.request().postDataJSON() as Record<string, any>;
    expect(sent.vaccines).toEqual(['herpes_zoster']);
    expect((sent.patient.history ?? []).map((d: { date: string }) => d.date)).toContain('2026-10-15');

    const v = decision.vaccines[0]!;
    const area = resultsArea(page);
    await expect(area.getByText(decision.decision_id, { exact: true })).toBeVisible();
    await expect(area.getByText(decision.rules_version, { exact: true })).toBeVisible();
    const card = resultCard(page, v.label ?? tr('de-CH', `vaccines.${v.vaccine}`));
    await expect(card.getByText(tr('de-CH', `presentation.status.${v.status}`), { exact: true }).first()).toBeVisible();
    if (v.next_due) await expect(card.locator(`time[datetime="${v.next_due}"]`).first()).toBeVisible();

    await expandRow(card);
    await expect(card.getByText(tr('de-CH', `presentation.recommendation.${v.recommended.value}`), { exact: true }).first()).toBeVisible();
    await expect(card.getByText(tr('de-CH', `presentation.pharmacy.${v.pharmacy.value}`), { exact: true }).first()).toBeVisible();

    const quotes = v.recommended.citations.map((c) => c.quote).filter((q) => q.trim() !== '');
    if (quotes.length > 0) {
      await card
        .getByRole('button', { name: new RegExp(`${escapeRe(`: ${tr('de-CH', 'results.dimension.recommendation')}`)}$`) })
        .click();
      const drawer = page.getByRole('dialog');
      await expect(drawer.locator('blockquote').filter({ hasText: quotes[0]!.slice(0, 40) }).first()).toBeVisible();
      await page.keyboard.press('Escape');
    }
  });

  test('assessment date 1 Jan 2027: the engine answers 422 and the page shows the unsupported-date state', async ({ page }) => {
    await page.goto('/');
    await fillMinimal(page, 'de-CH', { canton: 'ZH', ageYears: '66' });
    await pickVaccine(page, 'de-CH', 'herpes_zoster');
    await step(page, 3)
      .getByRole('button', { name: tr('de-CH', 'patient.assessmentDate.demoDate', { date: formatDate('de-CH', '2027-01-01') }) })
      .click();
    const answered = page.waitForResponse(isDecide);
    await submit(page, 'de-CH');
    const response = await answered;
    expect(response.status()).toBe(422);
    await expect(resultsArea(page).getByText(tr('de-CH', 'results.lifecycle.unsupportedDateTitle'))).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(0);
  });
});
