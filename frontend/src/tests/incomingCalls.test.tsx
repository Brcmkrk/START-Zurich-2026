import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { IncomingCallsPanel } from '../features/calls/IncomingCallsPanel';
import { applyIncomingCallToForm } from '../features/calls/callBridge';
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
