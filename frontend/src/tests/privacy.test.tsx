/**
 * Privacy guard for the whole app: nothing about the patient may reach browser storage or the URL, from the counter
 * screen (a typed question) or the form.
 *
 * NOTE: this renders the real <App/>, so it needs AssessmentPage, SourcesPage and AboutPage to exist (forks 2/3
 * of #31). Until they are merged this file fails at import time; that is expected and not a reason to skip it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../app/App';
import { AppProviders } from '../app/providers';
import i18n, { setLocale } from '../i18n';

const t = (key: string) => i18n.t(key);
const tc = (key: string) => i18n.t(key, { ns: 'counter' });
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The label of a field in the current language (required fields add a marker after it). */
const label = (key: string) => new RegExp(`^${escape(t(key))}`);

function stub503() {
  // No backend in unit tests: every API call fails like an unreachable service.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
  );
}

describe('privacy: the app keeps patient data in memory only', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    stub503();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await act(() => setLocale('de-CH'));
  });

  it('stores only vaxguide.language, nothing in sessionStorage, nothing in the URL', async () => {
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const pushState = vi.spyOn(window.history, 'pushState');

    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );

    // Opens on the counter screen: the pharmacist types the person's question.
    expect(await screen.findByRole('heading', { level: 1, name: tc('askLabel') })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: tc('askLabel') }), 'Ich bin 55 und wohne in Zürich. Grippe?');
    await user.click(screen.getByRole('button', { name: tc('read') }));
    // The engine is unreachable: the counter says so, and the question has gone nowhere else.
    expect(await screen.findByText(tc('apiDown'))).toBeInTheDocument();

    // The form view.
    await user.click(screen.getByRole('button', { name: tc('formView') }));
    expect(await screen.findByRole('heading', { level: 1, name: t('assessment.title') })).toBeInTheDocument();

    // Fill in patient facts.
    await user.selectOptions(screen.getByLabelText(label('patient.canton.label')), 'ZH');
    await user.type(screen.getByLabelText(label('patient.ageYears.label')), '55');

    // Switch language and visit every view.
    await user.click(screen.getByRole('button', { name: 'FR, Français' }));
    await user.click(screen.getByRole('button', { name: t('nav.sources') }));
    await user.click(screen.getByRole('button', { name: t('nav.about') }));
    await user.click(screen.getByRole('button', { name: t('nav.assessment') }));

    // The values survive language and view changes (they live in React state).
    expect(screen.getByLabelText(label('patient.ageYears.label'))).toHaveValue('55');

    // Submit: the backend is unreachable, which must not leak anything either.
    await user.click(screen.getByRole('button', { name: t('assessment.submit') }));
    // Wait for the "not reachable" state so the failed request has fully settled.
    expect(await screen.findByText(t('results.notConnectedTitle'))).toBeInTheDocument();

    const keysWritten = new Set(setItem.mock.calls.map(([key]) => key));
    expect(keysWritten).toEqual(new Set(['vaxguide.language']));
    expect(Object.keys(window.localStorage)).toEqual(['vaxguide.language']);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    expect(pushState).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
  });
});
