import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from '../i18n';
import type { BookletExtraction } from '../lib/api/bookletReader';
import { ExtractionPanel } from '../features/booklet/ExtractionPanel';
import { BookletUpload } from '../features/booklet/BookletUpload';
import { BookletImagesProvider } from '../features/booklet/imageStore';
import recorded from '../features/booklet/recordings/booklet.success.json';

const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

beforeEach(async () => {
  let n = 0;
  URL.createObjectURL = (() => `blob:test-${++n}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
  await i18n.changeLanguage('en-CH');
});

afterEach(async () => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
  vi.restoreAllMocks();
  await i18n.changeLanguage('de-CH');
});

function renderPanel(onExtracted: (r: BookletExtraction) => void) {
  const view = render(
    <BookletImagesProvider>
      <BookletUpload />
      <ExtractionPanel onExtracted={onExtracted} />
    </BookletImagesProvider>,
  );
  const input = view.container.querySelector<HTMLInputElement>('input[name="booklet-images"]')!;
  return { ...view, input };
}

async function addPages(input: HTMLInputElement, count: number) {
  const files = Array.from({ length: count }, (_, i) => new File([`page ${i + 1}`], `p${i + 1}.jpg`, { type: 'image/jpeg' }));
  fireEvent.change(input, { target: { files } });
  await screen.findByRole('list', { name: `Booklet pages (${count})` });
}

describe('ExtractionPanel', () => {
  it('sends nothing until the pharmacist asks, then reads each page and leaves every entry unverified', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify(recorded), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const onExtracted = vi.fn();
    const { input } = renderPanel(onExtracted);
    expect(screen.getByRole('button', { name: 'Read booklet' })).toBeDisabled();

    await addPages(input, 2);
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {

      fireEvent.click(screen.getByRole('button', { name: 'Read booklet' }));

    });
    await waitFor(() => expect(onExtracted).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) expect(String(call[0])).toBe('/api/booklet/read');

    const result = onExtracted.mock.calls[0]![0] as BookletExtraction;
    expect(result.source).toBe('backend');
    expect(result.records.length).toBeGreaterThan(0);
    expect(result.records.every((r) => r.verification_status !== 'verified' && !r.meta.human_confirmed)).toBe(true);

    expect(await screen.findByText('Extraction complete: review required')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Booklet pages (2)' });
    expect(within(list).getAllByText('Review required')).toHaveLength(2);
    expect(screen.queryByText('Demonstration booklet loaded: review required')).not.toBeInTheDocument();
    expect(screen.queryByText(/Not read from your images/)).not.toBeInTheDocument();
  });

  it('names the pages the reader read only once and shows the single-read reason on their entries', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ ...recorded, reads: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const onExtracted = vi.fn();
    const { input } = renderPanel(onExtracted);
    await addPages(input, 2);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Read booklet' }));
    });
    await waitFor(() => expect(onExtracted).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Pages 1, 2: read only once, not cross-checked: please check every entry.')).toBeInTheDocument();
    const result = onExtracted.mock.calls[0]![0] as BookletExtraction;
    expect(result.records.every((r) => r.meta.unclear && r.verification_status !== 'verified')).toBe(true);
  });

  it('says so when the reader is unavailable and never switches to synthetic data on its own', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const onExtracted = vi.fn();
    const { input } = renderPanel(onExtracted);
    await addPages(input, 1);

    await act(async () => {

      fireEvent.click(screen.getByRole('button', { name: 'Read booklet' }));

    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Extraction failed');
    expect(screen.getByText(/No synthetic data was used instead/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Booklet pages (1)' });
    expect(within(list).getByText('Extraction failed')).toBeInTheDocument();
    expect(onExtracted).not.toHaveBeenCalled();

    // Synthetic data only after the explicit, labelled action.
    expect(screen.getByText('Demonstration data')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Demonstration scenario'), { target: { value: 'B' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use demonstration data (synthetic)' }));
    });
    await waitFor(() => expect(onExtracted).toHaveBeenCalledTimes(1));
    const result = onExtracted.mock.calls[0]![0] as BookletExtraction;
    expect(result.source).toBe('demo');
    expect(result.scenario).toBe('B');
    expect(result.records.every((r) => r.meta.extraction_source === 'demo')).toBe(true);
    expect(await screen.findByText('Demonstration booklet loaded: review required')).toBeInTheDocument();
    expect(screen.getByText(/Not read from your images, not real patient data/)).toBeInTheDocument();
    // The images themselves still show that reading failed: the demo data did not come from them.
    expect(within(list).getByText('Extraction failed')).toBeInTheDocument();
  });

  it('offers a labelled demonstration booklet without any image, behind a disclosure', async () => {
    const onExtracted = vi.fn();
    renderPanel(onExtracted);
    const toggle = screen.getByRole('button', { name: 'Show demonstration data (synthetic)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use demonstration data (synthetic)' }));
    });
    await waitFor(() => expect(onExtracted).toHaveBeenCalledTimes(1));
    expect((onExtracted.mock.calls[0]![0] as BookletExtraction).source).toBe('demo');
  });

  it('marks entries read from an identical second page as possible duplicates without removing them', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify(recorded), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const onExtracted = vi.fn();
    const { input } = renderPanel(onExtracted);
    const same = () => new File(['identical page'], `copy-${Math.random()}.jpg`, { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [same(), same()] } });
    });
    await screen.findByText(/Same content as page 1/);

    await act(async () => {

      fireEvent.click(screen.getByRole('button', { name: 'Read booklet' }));

    });
    await waitFor(() => expect(onExtracted).toHaveBeenCalledTimes(1));
    const { records } = onExtracted.mock.calls[0]![0] as BookletExtraction;
    const page1 = records.filter((r) => r.source_page === 1);
    const page2 = records.filter((r) => r.source_page === 2);
    expect(page1.length).toBe(recorded.entries.length);
    expect(page2.length).toBe(recorded.entries.length);
    expect(page2.every((r) => r.meta.possible_duplicate_of !== null)).toBe(true);
    expect(page1.every((r) => r.meta.possible_duplicate_of === null)).toBe(true);
  });
});
