/// <reference lib="dom" />
/**
 * The settle helper the contrast checks wait on (settle.ts): it waits for a screen that settles, and a screen that
 * never settles fails the check instead of being measured as if it were at rest. Static pages, no app.
 */
import { expect, test } from '@playwright/test';
import { atRest, unsettled } from './settle';

test.describe('atRest before a contrast check', () => {
  test('a sheet that stays aria-busy fails and is named', async ({ page }) => {
    await page.setContent('<main><div class="cx-sheet" aria-busy="true">Empfohlen</div></main>');
    const error = await atRest(page, 1000).then(
      () => null,
      (e: Error) => e,
    );
    expect(error?.message).toContain('the screen settles before the contrast check');
    expect(error?.message).toContain('aria-busy div.cx-sheet');
  });

  test('an animation that does not end in time fails and is named; an infinite one is not waited for', async ({
    page,
  }) => {
    await page.setContent(
      `<style>
        @keyframes fade { from { opacity: 0 } }
        @keyframes pulse { 50% { opacity: 0.35 } }
        .slow { animation: fade 60s both }
        .dot { animation: pulse 1s infinite }
      </style>
      <p class="slow">Empfohlen</p><span class="dot"></span>`,
    );
    expect(await unsettled(page)).toEqual(['animation fade p.slow']);
    await expect(atRest(page, 1000)).rejects.toThrow('animation fade p.slow');
  });

  test('waits until the busy mark goes and the fade ends', async ({ page }) => {
    await page.setContent(
      `<style>@keyframes fade { from { opacity: 0 } } .cell { animation: fade 400ms both }</style>
      <div class="cx-sheet" aria-busy="true"><p class="cell">Empfohlen</p></div>`,
    );
    await page.evaluate(() => setTimeout(() => document.querySelector('.cx-sheet')!.removeAttribute('aria-busy'), 600));
    await atRest(page);
    expect(await unsettled(page)).toEqual([]);
    expect(await page.locator('.cx-sheet').getAttribute('aria-busy')).toBeNull();
  });
});
