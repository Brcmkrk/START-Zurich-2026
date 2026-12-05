/// <reference lib="dom" />
import { expect, type Page } from '@playwright/test';

/**
 * What still moves on the screen: every element marked aria-busy="true" (a sheet waiting on the engine is dimmed) and
 * every finite animation or transition still running (answer cells fade in). Infinite ones (a pulsing dot, a drifting
 * light) never end, so they are not waited for. Each entry names its element, so a failure says what never settled.
 */
export function unsettled(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const name = (el: Element | null) =>
      el ? [el.tagName.toLowerCase(), el.id && `#${el.id}`, ...Array.from(el.classList, (c) => `.${c}`)].join('') : '?';
    const busy = Array.from(document.querySelectorAll('[aria-busy="true"]'), (el) => `aria-busy ${name(el)}`);
    const moving = document
      .getAnimations()
      .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
      .map((a) => {
        const what =
          a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? a.transitionProperty : a.id;
        return `animation ${what} ${name(a.effect instanceof KeyframeEffect ? a.effect.target : null)}`;
      });
    return [...busy, ...moving];
  });
}

/**
 * Waits until the screen is at rest before a contrast check, so axe measures what the pharmacist sees once the screen
 * has settled, not a cell mid-fade. A screen that never settles (a sheet left aria-busy, an animation that does not
 * end) fails here and names what kept moving; it is never measured as if it had settled.
 */
export async function atRest(page: Page, timeout?: number) {
  await expect
    .poll(() => unsettled(page), { message: 'the screen settles before the contrast check', timeout })
    .toEqual([]);
}
