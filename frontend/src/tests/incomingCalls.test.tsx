import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { IncomingCallsPanel, checkFirstText } from '../features/calls/IncomingCallsPanel';
import { applyIncomingCallToForm, counterFactsOfCall } from '../features/calls/callBridge';
import type { IncomingCallEntry } from '../lib/api/voiceDesk';

const SAMPLE_CALL: IncomingCallEntry = {
  id: 'call_1',
  received_at: '2026-12-05T13:10:00+01:00',
  language: 'de',
  vaccines: ['herpes_zoster'],
  patient: {
    canton: 'ZH',
    age_years: 55,
    pregnant: false,
    immunodeficiency: null,
    vaccination_record_available: true,
  },
  complete: false,
  open_question: {
    field: 'immunodeficiency',
    text: 'Hat die Person eine Immunschwäche?',
    options: [{ value: 'none', label: 'Nein' }],
  },
  headline: null,
};

function renderPanel(onOpenCall = vi.fn()) {
  return render(
    <I18nextProvider i18n={i18n}>
      <IncomingCallsPanel onOpenCall={onOpenCall} pollIntervalMs={60_000} />
    </I18nextProvider>,
  );
}

describe('IncomingCallsPanel (#88)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stays hidden with no error when /voice-desk/calls is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })));
    const { container } = renderPanel();
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith('/voice-desk/calls', expect.anything());
    });
    expect(container).toBeEmptyDOMElement();
  });

  it('lists incoming calls, opens one, and removes it on Called back', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/calls')) {
        return new Response(JSON.stringify({ calls: [SAMPLE_CALL] }), { status: 200 });
      }
      if (url.endsWith('/calls/done')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onOpen = vi.fn();
    renderPanel(onOpen);

    expect(await screen.findByText(/Hat die Person eine Immunschwäche\?/)).toBeInTheDocument();
    expect(screen.getByText(/ZH/)).toBeInTheDocument();
    expect(screen.getByText(/55/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: i18n.t('incomingCalls.open') }));
    expect(onOpen).toHaveBeenCalledWith(SAMPLE_CALL);

    await user.click(screen.getByRole('button', { name: i18n.t('incomingCalls.calledBack') }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/voice-desk/calls/done',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ id: 'call_1' }) }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByText(/Hat die Person eine Immunschwäche\?/)).not.toBeInTheDocument();
    });
  });

  it('with two calls, each Open and Called back names its own caller; focus moves on and a status line says so', async () => {
    const user = userEvent.setup();
    const second: IncomingCallEntry = { ...SAMPLE_CALL, id: 'call_2', received_at: '2026-12-05T13:25:00+01:00' };
    let queue = [SAMPLE_CALL, second];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/calls')) return new Response(JSON.stringify({ calls: queue }), { status: 200 });
      if (url.endsWith('/calls/done')) {
        const { id } = JSON.parse(String(init?.body)) as { id: string };
        queue = queue.filter((c) => c.id !== id);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onOpen = vi.fn();
    renderPanel(onOpen);

    const time = (iso: string) => new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    const label1 = i18n.t('incomingCalls.caller', { time: time(SAMPLE_CALL.received_at) });
    const label2 = i18n.t('incomingCalls.caller', { time: time(second.received_at) });
    await screen.findByText(label2);
    // the visible button text stays the accessible name; the caller and time describe which call it acts on
    const open2 = screen.getByRole('button', { name: i18n.t('incomingCalls.open'), description: label2 });
    expect(screen.getAllByRole('button', { name: i18n.t('incomingCalls.open') })).toHaveLength(2);
    await user.click(open2);
    expect(onOpen).toHaveBeenCalledWith(second);

    const done1 = screen.getByRole('button', { name: i18n.t('incomingCalls.calledBack'), description: label1 });
    done1.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByText(label1)).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith('/voice-desk/calls/done', expect.objectContaining({ body: JSON.stringify({ id: 'call_1' }) }));
    // focus went to the row that took its place, not to <body>
    expect(screen.getByRole('button', { name: i18n.t('incomingCalls.open'), description: label2 })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(i18n.t('incomingCalls.cleared', { caller: label1 }));
  });

  it('counterFactsOfCall keeps "weakened immune system: yes" without a severity', () => {
    const entry: IncomingCallEntry = {
      ...SAMPLE_CALL,
      patient: { canton: 'ZH', age_years: 67, immunodeficiency: null, immunodeficiency_present: true },
    };
    const { facts } = counterFactsOfCall(entry);
    expect(facts.immunodeficiency).toBeNull();
    expect(facts.immunodeficiency_present).toBe(true);
    expect(counterFactsOfCall({ ...entry, patient: { canton: 'ZH', age_years: 67, immunodeficiency_present: false } }).facts)
      .toMatchObject({ immunodeficiency: 'none', immunodeficiency_present: false });
    expect(counterFactsOfCall(SAMPLE_CALL).facts.immunodeficiency_present).toBeNull();
  });

  it('maps incoming call patient fields onto the assessment form via applyIncomingCallToForm', () => {
    const setValue = vi.fn();
    applyIncomingCallToForm(SAMPLE_CALL, setValue as never);
    expect(setValue).toHaveBeenCalledWith('canton', 'ZH', expect.anything());
    expect(setValue).toHaveBeenCalledWith('ageYears', '55', expect.anything());
    expect(setValue).toHaveBeenCalledWith('safety.pregnancy', 'no', expect.anything());
    expect(setValue).toHaveBeenCalledWith('safety.immunodeficiency', 'unknown', expect.anything());
    expect(setValue).toHaveBeenCalledWith('vaccines', ['herpes_zoster'], expect.anything());
  });
});

describe('check first (callback mode, #43)', () => {
  it('names the fields to check, deduplicated, and never shows an unknown id', async () => {
    await i18n.changeLanguage('de-CH');
    const t = (k: string) => i18n.t(k);
    expect(checkFirstText(SAMPLE_CALL, t)).toBeNull();
    const entry = { ...SAMPLE_CALL, to_check: ['age_years', 'immunodeficiency', 'immunodeficiency_present', 'vaccines', 'free text'] };
    expect(checkFirstText(entry, t)).toBe(
      [t('patient.ageYears.label'), t('safety.short.immunodeficiency'), t('incomingCalls.vaccinesField')].join(', '),
    );
    expect(checkFirstText(entry, t)).not.toContain('free text');
  });
});
