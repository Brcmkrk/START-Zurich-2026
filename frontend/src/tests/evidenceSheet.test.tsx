/**
 * The counter's source sheet (EvidenceSheet) and the engine's rule id: the id stays on the sheet, verbatim, but as a
 * folded technical reference after the reason and the sources, never in the answer/reason block (issue #85).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Decision } from '../types/api';
import { EvidenceSheet } from '../features/counter/EvidenceSheet';
import zosterDe from '../features/results/fixtures/recorded/zoster-first-dose.de.decision.json';

const decision = zosterDe as unknown as Decision;
const zoster = decision.vaccines.find((v) => v.vaccine === 'herpes_zoster')!;

// jsdom has no showModal(): open and close the native dialog by its attribute.
const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
const saved = { showModal: proto.showModal, close: proto.close };
beforeAll(() => {
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterAll(() => Object.assign(proto, saved));

const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('EvidenceSheet: the rule id as a technical reference', () => {
  it('keeps the rule id out of the answer and the reason and shows it, labelled, after the sources', async () => {
    const user = userEvent.setup();
    const ruleId = zoster.recommended.rule_id;
    expect(ruleId).toBe('hz.rec.age65');
    render(
      <EvidenceSheet
        decision={decision}
        selection={{ vaccine: 'herpes_zoster', row: 'recommended' }}
        rowLabel={(r) => r}
        onClose={() => {}}
      />,
    );
    const dialog = screen.getByRole('dialog');
    const answer = dialog.querySelector('.cx-ev-answer')!;
    const reason = dialog.querySelector('.cx-ev-reason')!;
    expect(reason).toHaveTextContent('Ab 65 empfohlen (2 Dosen, 0 und 2 Monate).');
    expect(answer.textContent).not.toContain(ruleId);
    expect(reason.textContent).not.toContain(ruleId);
    // The old "Regel <id>" pill next to the reason is gone.
    expect(dialog.querySelector('.cx-ev-rule')).toBeNull();
    expect(within(dialog).queryByText(/^Regel\b/)).toBeNull();

    // Still on the sheet, verbatim, inside a "Technische Details" fold that comes after the sources.
    const id = within(dialog).getByText(ruleId);
    const fold = id.closest('details')!;
    expect(fold).not.toBeNull();
    expect(fold).not.toHaveAttribute('open');
    const summary = fold.querySelector('summary')!;
    expect(summary).toHaveTextContent('Technische Details');
    expect(within(fold).getByText('Technische Referenz des Beurteilungsdienstes')).toBeInTheDocument();
    expect(within(fold).getByText(/Bezeichnet die Regel für Audit und Support/)).toBeInTheDocument();
    const cites = dialog.querySelector('.cx-ev-cites')!;
    expect(cites.querySelectorAll('blockquote')).toHaveLength(zoster.recommended.citations.length);
    expect(follows(reason, cites)).toBe(true);
    expect(follows(cites, fold)).toBe(true);
    expect(cites.textContent).not.toContain(ruleId);

    await user.click(summary);
    expect(fold).toHaveAttribute('open');
  });

  it('moves each calculation step’s rule id out of the steps into one fold after them', () => {
    render(
      <EvidenceSheet decision={decision} selection={{ vaccine: 'herpes_zoster', row: 'calc' }} rowLabel={(r) => r} onClose={() => {}} />,
    );
    const dialog = screen.getByRole('dialog');
    const steps = dialog.querySelector('ol.cx-calc')!;
    expect(steps.querySelectorAll('li')).toHaveLength(zoster.calculation.length);
    const withId = zoster.calculation.map((c, i) => ({ id: c.rule_id, n: i + 1 })).filter((x) => x.id);
    expect(withId.length).toBeGreaterThan(0);
    for (const { id } of withId) expect(steps.textContent).not.toContain(id!);

    const fold = dialog.querySelector('details.cx-tech')!;
    expect(follows(steps, fold)).toBe(true);
    expect(fold.querySelector('summary')).toHaveTextContent('Technische Details');
    for (const { id, n } of withId) {
      const dd = within(fold as HTMLElement).getByText(id!);
      expect(dd.previousElementSibling).toHaveTextContent(`Schritt ${String(n).padStart(2, '0')}`);
    }
  });
});
