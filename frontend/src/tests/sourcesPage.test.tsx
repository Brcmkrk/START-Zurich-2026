import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Meta } from '../types/api';
import { SourcesPage } from '../features/sources/SourcesPage';
import recordedMeta from '../features/results/fixtures/recorded/meta.json';

const fetchMeta = vi.hoisted(() => vi.fn<(signal?: AbortSignal) => Promise<Meta>>());
vi.mock('../lib/api/meta', () => ({ fetchMeta }));

function renderPage(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const catalogueSection = () => screen.getByRole('region', { name: 'Quellenkatalog' });
const entry = (id: string) =>
  within(catalogueSection())
    .getAllByRole('article')
    .find((a) => a.getAttribute('aria-label')?.startsWith(`${id}:`))!;

beforeEach(() => {
  fetchMeta.mockReset();
});

describe('SourcesPage', () => {
  it('shows the catalogue D01-D05 and T01 even before the assessment service answers', () => {
    renderPage(<SourcesPage active={false} />);
    const ids = within(catalogueSection())
      .getAllByRole('article')
      .map((a) => a.getAttribute('aria-label')!.split(':')[0]);
    expect(ids).toEqual(['D01', 'D02', 'D03', 'D04', 'D05', 'T01']);
    expect(within(entry('D01')).getByText('Version der Quelle').nextElementSibling).toHaveTextContent('Stand Februar 2026');
    expect(within(entry('D02')).getByText('Art').nextElementSibling).toHaveTextContent('Rechtliches Referenzdokument');
    // Unknown metadata reads "nicht angegeben", never a guess.
    expect(within(entry('D05')).getByText('Version der Quelle').nextElementSibling).toHaveTextContent('nicht angegeben');
    expect(within(entry('T01')).getByText('Kein freigegebener Link')).toBeInTheDocument();
    expect(fetchMeta).not.toHaveBeenCalled();
  });

  it('describes the T01 sheets and the Rules columns, and gives the precedence note as the dataset’s statement', () => {
    renderPage(<SourcesPage active={false} />);
    const t01 = screen.getByRole('region', { name: 'Kantonale Tabelle (T01)' });
    for (const sheet of ['Overview', 'Rules', 'Cantons', 'National_2027', 'README']) {
      expect(within(t01).getByText(sheet)).toBeInTheDocument();
    }
    const table = within(t01).getByRole('table', { name: 'Spalten im Blatt «Rules»' });
    expect(within(table).getByRole('rowheader', { name: 'Pharmacist may vaccinate' })).toBeInTheDocument();
    expect(within(table).getByRole('rowheader', { name: 'pharmaSuisse 11.11.2026' })).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(12);
    expect(within(t01).getByText(/^Laut Datensatz übernimmt die Tabelle den kantonalen Text/)).toBeInTheDocument();
    expect(within(t01).getByText(/keine Regel dieser Anwendung/)).toBeInTheDocument();
  });

  it('merges /api/meta and shows only approved https links, opened on click', async () => {
    const meta = {
      ...(recordedMeta as unknown as Meta),
      sources: [
        ...((recordedMeta as unknown as Meta).sources ?? []),
        // Not https: never a link, and its host is not approved.
        { doc_id: 'X01', title: 'Fremde Quelle', version: '1', page: null, quote: '', url: 'http://evil.example/x.pdf' },
        // A passage with a script URL: shown as text, no link.
        { doc_id: 'T01', title: 'Kantonale Tabelle', version: 'Stand 02.12.2026', page: null, quote: 'ZH|influenza: Y  (min. age 16)', url: 'javascript:alert(1)' },
      ],
    } as Meta;
    fetchMeta.mockResolvedValue(meta);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPage(<SourcesPage active />);

    expect(await screen.findByText(/^Vom Beurteilungsdienst gemeldete Quellen: 8 Quellen$/)).toBeInTheDocument();
    const d01Link = within(entry('D01')).getByRole('link', { name: /Quelle öffnen \(www\.bag\.admin\.ch\)/ });
    expect(d01Link).toHaveAttribute('href', 'https://www.bag.admin.ch/de/schweizerischer-impfplan');
    expect(within(entry('X01')).queryByRole('link')).toBeNull();
    expect(within(entry('T01')).queryByRole('link')).toBeNull();

    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href')).toMatch(/^https:\/\//);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(screen.queryByRole('link', { name: /evil/ })).toBeNull();
    expect(open).not.toHaveBeenCalled();

    // Only reported entries with a passage are listed as passages; T01 is labelled a dataset extract, verbatim.
    const passages = screen.getByRole('region', { name: 'Vom Beurteilungsdienst gemeldete Textstellen' });
    const items = within(passages).getAllByRole('article');
    expect(items).toHaveLength(1);
    expect(within(items[0]!).getByText(/^Auszug aus dem Hackathon-Datensatz/)).toBeInTheDocument();
    expect(items[0]!.querySelector('blockquote')!.textContent).toBe('ZH|influenza: Y  (min. age 16)');
    expect(within(items[0]!).queryByRole('link')).toBeNull();
  });

  it('keeps the catalogue visible with a retry when the service cannot be reached', async () => {
    fetchMeta.mockRejectedValue(new Error('offline'));
    renderPage(<SourcesPage active />);
    expect(await screen.findByText('Quellenliste zurzeit nicht verfügbar')).toBeInTheDocument();
    expect(screen.getByText(/feste Quellenkatalog/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument();
    expect(within(catalogueSection()).getAllByRole('article')).toHaveLength(6);
  });
});
