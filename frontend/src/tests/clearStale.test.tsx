/**
 * Clearing an assessment cancels the request still on its way, and an answer that arrives afterwards can never
 * repopulate the cleared assessment (STEP 2 §14).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../app/App';
import { AppProviders } from '../app/providers';
import i18n from '../i18n';
import { fieldDomId } from '../features/assessment/factMapping';
import { ESSENTIAL_SAFETY_QUESTIONS } from '../features/assessment/model';
import recordedDecision from '../features/replay/recordings/zh-1971-flu-zoster.de.decision.json';

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const label = (key: string) => new RegExp(`^${escape(t(key))}`);

describe('clear: cancels the request and drops a late answer', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a decision that arrives after "Clear assessment" is not shown, and the request was aborted', async () => {
    let decideSignal: AbortSignal | null = null;
    let resolveDecide: ((r: Response) => void) | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (String(url).includes('/decide')) {
          decideSignal = init?.signal ?? null;
          // Ignores the abort on purpose: the late answer still "arrives".
          return new Promise<Response>((resolve) => {
            resolveDecide = resolve;
          });
        }
        return Promise.reject(new TypeError('Failed to fetch'));
      }),
    );

    const user = userEvent.setup();
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );

    // The app opens on the Impfberatung; the five-section form is the navigation item next to it.
    await user.click(await screen.findByRole('button', { name: t('nav.assessment') }));
    await user.click(await screen.findByRole('radio', { name: t('history.completeness.unknown') }));
    await user.type(screen.getByRole('combobox', { name: label('patient.canton.label') }), 'ZH');
    await user.keyboard('{Enter}');
    await user.type(screen.getByLabelText(label('patient.ageYears.label')), '55');
    for (const id of ESSENTIAL_SAFETY_QUESTIONS) {
      await user.click(document.querySelector<HTMLInputElement>(`input[name="${fieldDomId(`safety.${id}`)}-radio"][value="unknown"]`)!);
    }
    await user.click(screen.getByRole('button', { name: t('review.submit') }));
    expect(resolveDecide).not.toBeNull();

    // Clear while the request is on its way.
    await user.click(screen.getAllByRole('button', { name: t('assessment.clear') })[0]!);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t('assessment.clearDialog.confirm') }));
    expect(await screen.findByText(t('assessment.cleared'))).toBeInTheDocument();
    expect(decideSignal!.aborted).toBe(true);

    // The late answer arrives anyway.
    await act(async () => {
      resolveDecide!(new Response(JSON.stringify(recordedDecision), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(screen.queryByText(t('results.summaryTitle'))).not.toBeInTheDocument();
    expect(screen.getByText(t('results.empty'))).toBeInTheDocument();
    expect(screen.getByLabelText(label('patient.ageYears.label'))).toHaveValue('');
  }, 20_000); // the whole app, five sections: slower than a unit test under a parallel run
});
