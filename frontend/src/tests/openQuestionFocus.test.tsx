import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import '../features/counter/strings';
import { OpenQuestion } from '../features/counter/OpenQuestion';

const noop = () => undefined;
const card = (
  missing: ('canton' | 'age')[],
  rest: { decided?: boolean; unread?: number; reading?: boolean } = {},
) => (
  <StrictMode>
    <OpenQuestion
      {...rest}
      question={null}
      openCount={0}
      missing={missing}
      previews={null}
      meta={undefined}
      busy={false}
      onAnswer={noop}
      onSetFact={noop}
      onPreview={noop}
    />
  </StrictMode>
);

// StrictMode, as in `npm run dev`: React runs mount effects twice there, and the focus rule must not count runs
describe('the question card and focus', () => {
  it('takes no focus when it first appears', () => {
    render(card(['age']));
    expect(document.activeElement?.tagName).toBe('BODY');
  });

  it('moves focus to the new question when the asked fact changes and the old control went away', () => {
    const { rerender } = render(card(['canton']));
    expect(document.activeElement?.tagName).toBe('BODY');
    rerender(card(['age']));
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toMatch(/alt/i);
  });

  // the cards with no question left: no verdict, booklet rows still unread, pages still being read, all answered
  it.each([
    ['no verdict', { decided: false }],
    ['unread booklet rows', { unread: 2 }],
    ['pages still being read', { reading: true }],
    ['all answered', {}],
  ])('moves focus to the heading when the canton is given and the next card says %s', (_name, rest) => {
    const { rerender } = render(card(['canton'], rest));
    expect(document.activeElement?.tagName).toBe('BODY');
    rerender(card([], rest));
    expect(document.activeElement?.tagName).toBe('H2');
  });
});
