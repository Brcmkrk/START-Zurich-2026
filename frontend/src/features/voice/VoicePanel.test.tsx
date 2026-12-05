import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import i18n from '../../i18n';
import { VoicePanel } from './VoicePanel';

describe('VoicePanel availability probe', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stays hidden when the local service reports that transcription is not implemented', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);

    render(<VoicePanel onFields={() => {}} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/voice/transcribe', expect.objectContaining({ method: 'HEAD' })));
    expect(screen.queryByRole('heading', { name: i18n.t('voice.title') })).not.toBeInTheDocument();
  });

  it('shows the panel when GET /api/voice/status returns available: true', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ available: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    render(<VoicePanel onFields={() => {}} />);

    expect(await screen.findByRole('heading', { name: i18n.t('voice.title') })).toBeInTheDocument();
  });
});
