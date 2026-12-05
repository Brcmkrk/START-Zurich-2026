import { expect, type Page } from '@playwright/test';

/**
 * Waits until the screen is at rest before a contrast check: answer cells fade in and a sheet waiting on the engine is
 * dimmed, so axe measuring mid-fade reports contrast the pharmacist never sees once the screen has settled.
 */
export async function atRest(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          !document.querySelector('[aria-busy="true"]') &&
          document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
      ),
    )
    .toBe(true);
}
