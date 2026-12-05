/**
 * Privacy guard for the whole app: nothing about the patient may reach browser storage or the URL, from the counter
 * screen (a typed question and a booklet scan) or the form.
 *
 * It renders the real <App/> and goes through the STEP 2 form (history availability, canton, age, essential
 * safety questions) up to a request that fails like an unreachable service.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../app/App';
import { AppProviders } from '../app/providers';
import i18n, { setLocale } from '../i18n';
import { fieldDomId } from '../features/assessment/factMapping';
import { ESSENTIAL_SAFETY_QUESTIONS } from '../features/assessment/model';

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

    // Opens on the Impfberatung: first the booklet photos, then what the person asks.
    expect(await screen.findByRole('heading', { level: 1, name: tc('title') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('nav.counter') })).toHaveAttribute('aria-current', 'page');
    // A booklet scan is read at once, and only by the local engine (unreachable here: the page counts as failed).
    const scan = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'seite-1.jpg', { type: 'image/jpeg' });
    await user.upload(document.querySelector<HTMLInputElement>('input[name="counter-scans"]')!, scan);
    expect(await screen.findByText(new RegExp(escape(tc('bookletFailed_one'))))).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: tc('askLabel') }), 'Ich bin 55 und wohne in Zürich. Grippe?');
    await user.click(screen.getByRole('button', { name: tc('read') }));
    // The engine is unreachable: the counter says so, and the question has gone nowhere else.
    expect(await screen.findByText(tc('apiDown'))).toBeInTheDocument();

    // To the five-section form through the one main navigation.
    await user.click(screen.getByRole('button', { name: t('nav.assessment') }));
    expect(await screen.findByRole('heading', { level: 1, name: t('assessment.title') })).toBeInTheDocument();

    // Fill in what is required: history availability, canton, age and the essential safety questions ("Unknown").
    await user.click(screen.getByRole('radio', { name: t('history.completeness.unknown') }));
    await user.type(screen.getByRole('combobox', { name: label('patient.canton.label') }), 'Zürich');
    await user.keyboard('{Enter}');
    await user.type(screen.getByLabelText(label('patient.ageYears.label')), '55');
    for (const id of ESSENTIAL_SAFETY_QUESTIONS) {
      const radio = document.querySelector<HTMLInputElement>(`input[name="${fieldDomId(`safety.${id}`)}-radio"][value="unknown"]`);
      expect(radio, id).not.toBeNull();
      await user.click(radio!);
    }

    // Switch language and visit every view.
    await user.click(screen.getByRole('button', { name: 'FR, Français' }));
    await user.click(screen.getByRole('button', { name: t('nav.sources') }));
    await user.click(screen.getByRole('button', { name: t('nav.about') }));
    await user.click(screen.getByRole('button', { name: t('nav.assessment') }));

    // The values survive language and view changes (they live in React state).
    expect(screen.getByLabelText(label('patient.ageYears.label'))).toHaveValue('55');

    // Submit: the backend is unreachable, which must not leak anything either.
    await user.click(screen.getByRole('button', { name: t('review.submit') }));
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
  }, 20_000); // the whole app, five sections: slower than a unit test under a parallel run

  it('a phone call opened from the callback queue stays in memory too: counter, form, storage, URL', async () => {
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const pushState = vi.spyOn(window.history, 'pushState');
    // jsdom has no IndexedDB: a stub whose every entry point must stay unused (the app may not even look for it)
    const idb = { open: vi.fn(), deleteDatabase: vi.fn(), databases: vi.fn(async () => []) };
    vi.stubGlobal('indexedDB', idb);
    expect(window.indexedDB).toBe(idb);
    // The voice loop's event stream (fictional call): the callback queue, then nothing else.
    const entry = {
      id: 'f00dcafe',
      received_at: '2026-12-05T10:05:00',
      language: 'de',
      vaccines: ['influenza'],
      patient: { canton: 'BE', age_years: 71, pregnant: false },
      complete: false,
      open_question: { id: 'immunodeficiency', text: 'Haben Sie ein geschwächtes Immunsystem?' },
    };
    class Stream {
      readyState = 0;
      onopen: ((e: Event) => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          this.readyState = 1;
          this.onopen?.(new Event('open'));
          this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type: 'inbox', calls: [entry] }) }));
        });
      }
      close() {
        this.readyState = 2;
      }
    }
    vi.stubGlobal('EventSource', Stream);

    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    const queue = await screen.findByRole('region', { name: t('incomingCalls.title') });
    await user.click(within(queue).getByRole('button', { name: t('incomingCalls.open') }));
    const time = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' }).format(new Date(entry.received_at));
    expect(await screen.findByRole('region', { name: i18n.t('fromCall', { ns: 'counter', time }) })).toBeInTheDocument();
    // the engine is unreachable here: the counter says so, the call's facts went nowhere else
    expect(await screen.findByText(tc('apiDown'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('nav.assessment') }));
    expect(screen.getByLabelText(label('patient.ageYears.label'))).toHaveValue('71');

    const keysWritten = new Set(setItem.mock.calls.map(([key]) => key));
    keysWritten.delete('vaxguide.language');
    expect([...keysWritten]).toEqual([]);
    expect(window.sessionStorage.length).toBe(0);
    expect(idb.open).not.toHaveBeenCalled();
    expect(idb.deleteDatabase).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    expect(pushState).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
  }, 20_000);
});
