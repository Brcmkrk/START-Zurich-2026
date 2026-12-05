/**
 * Sources a French-speaking pharmacist can read, the data date in the results header, the rules version in the footer
 * and no product name in any recorded passage. Fixtures are real engine answers (fixtures/recorded/README.md,
 * "Later edits"): sources-local.{de,fr} were recorded on task/sources-version with the data pack loaded.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../i18n';
import { datasetDateFrom, toAssessmentResult, type AssessmentContext } from '../lib/api/adapters';
import { parseDecision, parseMeta } from '../lib/api/schemas';
import { mergeCatalogue } from '../features/sources/catalogue';
import { EvidenceItem } from '../features/results/components/EvidenceItem';
import { sourceLine } from '../features/counter/patientLink.js';
import { AppFooter } from '../components/layout/AppFooter';
import { fetchMeta } from '../lib/api/meta';
import type { Citation, VaccineId } from '../types/api';
import meta from '../features/results/fixtures/recorded/meta.json';
import localFr from '../features/results/fixtures/recorded/sources-local.fr.decision.json';
import localDe from '../features/results/fixtures/recorded/sources-local.de.decision.json';
import zosterFr from '../features/results/fixtures/recorded/zoster-first-dose.fr.decision.json';

vi.mock('../lib/api/meta', () => ({ fetchMeta: vi.fn() }));

const catalogue = mergeCatalogue(meta);
const input = { assessmentDate: '2026-12-05', canton: 'ZH', ageYears: 70, birthDate: null };
const requested: VaccineId[] = ['influenza', 'herpes_zoster'];
const result = (json: unknown, extra: Partial<AssessmentContext> = {}) =>
  toAssessmentResult(parseDecision(json), { requested, catalogue, input, evaluatedAt: '2026-12-05T10:00:00.000Z', ...extra });

type Recorded = { vaccines: { vaccine: string; recommended: { citations: unknown[] } }[] };
const fluCite = (json: Recorded) => json.vaccines.find((v) => v.vaccine === 'influenza')!.recommended.citations[0] as Citation;

afterEach(async () => {
  cleanup();
  vi.mocked(fetchMeta).mockReset();
  await i18n.changeLanguage('de-CH');
});

describe('data date in the results header (rules_version now carries the pack hash)', () => {
  it('reads the date from the hashed rules_version and from dataset_date', () => {
    expect(datasetDateFrom('datapack-2026-12-02+a342edde / engine 0.1.0')).toBe('2026-12-02');
    expect(datasetDateFrom('datapack-2026-12-02 / engine 0.1.0')).toBe('2026-12-02');
    expect(datasetDateFrom('datapack-2026-12-02+zz / engine 0.1.0')).toBeNull();
    expect(result(localDe).dataset_frozen_at).toBe('2026-12-02');
    const { dataset_date: _drop, ...noField } = structuredClone(localDe);
    expect(result(noField).dataset_frozen_at).toBe('2026-12-02');
    expect(result(localDe).ruleset_version).toBe(localDe.rules_version);
  });
});

describe('French answer: the French plan passage reaches the screen', () => {
  it('keeps quote_local, page_local and doc_local through validation', () => {
    const c = fluCite(parseDecision(localFr));
    expect(c.quote_local).toMatch(/^La vaccination annuelle contre la grippe saisonnière/);
    expect(c.page_local).toBe(15);
    expect(c.doc_local).toMatchObject({
      doc_id: 'D01_FR',
      title: 'Plan de vaccination suisse 2026',
      version: 'Février 2026',
      publisher: 'OFSP / CFV',
    });
    // a German answer has none
    expect(fluCite(parseDecision(localDe)).quote_local).toBeUndefined();
  });

  it('maps the French passage into the evidence entry, with an approved link to the French plan', () => {
    const flu = result(localFr).vaccines.find((v) => v.vaccine_id === 'influenza')!;
    const ev = flu.recommendation!.evidence[0]!;
    expect(ev.exact_excerpt).toBe(fluCite(localFr).quote); // the original stays the citation's identity
    expect(ev.local).toMatchObject({
      source_id: 'D01_FR',
      document_title: 'Plan de vaccination suisse 2026',
      exact_excerpt: fluCite(localFr).quote_local,
      page_number: 15,
      language: 'fr',
    });
    expect(ev.local!.source_url).toMatch(/^https:\/\/www\.bag\.admin\.ch\/dam\/fr\/.*#page=15$/);
  });

  it('the evidence card leads with the French edition and keeps the German original folded beneath', async () => {
    await i18n.changeLanguage('fr-CH');
    const flu = result(localFr).vaccines.find((v) => v.vaccine_id === 'influenza')!;
    render(<EvidenceItem evidence={flu.recommendation!.evidence[0]!} />);
    const card = screen.getByRole('article', { name: 'D01: Plan de vaccination suisse 2026' });
    const quotes = card.querySelectorAll('blockquote');
    expect(quotes[0]!.textContent).toBe(fluCite(localFr).quote_local);
    expect(quotes[0]!.getAttribute('lang')).toBe('fr');
    expect(within(card).getByText(/Version de la source: Février 2026/)).toBeTruthy();
    expect(within(card).getByText('Éditeur: OFSP / CFV')).toBeTruthy();
    const fold = card.querySelector('details')!;
    expect(fold.querySelector('summary')!.textContent).toBe('Même passage dans l’édition allemande');
    expect(fold.querySelector('blockquote')!.textContent).toBe(fluCite(localFr).quote);
    expect(fold.querySelector('blockquote')!.getAttribute('lang')).toBe('de');
    expect(within(card).getByRole('link', { name: /Ouvrir la source officielle/ }).getAttribute('href')).toMatch(/\/dam\/fr\//);
  });

  it('a German answer shows the German passage, with no fold', () => {
    const flu = result(localDe).vaccines.find((v) => v.vaccine_id === 'influenza')!;
    render(<EvidenceItem evidence={flu.recommendation!.evidence[0]!} />);
    const card = screen.getByRole('article', { name: 'D01: Schweizerischer Impfplan 2026' });
    expect(card.querySelector('blockquote')!.textContent).toBe(fluCite(localDe).quote);
    expect(within(card).queryByText('Gleiche Stelle in der deutschen Ausgabe')).toBeNull();
    expect(card.querySelectorAll('blockquote')).toHaveLength(1);
  });

  it('the patient sheet names the French plan on a French sheet', () => {
    // the sheet's own line (patientLink.sourceLine, shared with the phone page) names the French plan and takes the
    // page of the French edition from the engine's page_local
    expect(sourceLine({ ...fluCite(localFr), page_local: 16 }, 'fr')).toBe(
      'Source : Plan de vaccination suisse 2026 (OFSP/CFV), état : février 2026, p. 16',
    );
    expect(sourceLine(fluCite(localFr), 'fr')).toBe(
      'Source : Plan de vaccination suisse 2026 (OFSP/CFV), état : février 2026, p. 15',
    );
    expect(sourceLine(fluCite(localDe), 'de')).toBe('Quelle: Schweizerischer Impfplan 2026, Stand Februar 2026, S. 15');
  });

  it('the French demo recording carries the French passages too', () => {
    const cites = JSON.stringify(zosterFr);
    expect(cites).toContain('"doc_id":"D01_FR"');
  });
});

describe('footer: rules version and the start-up source check', () => {
  const wrap = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AppFooter />
      </QueryClientProvider>,
    );

  it('shows the engine rules version and that every passage was found', async () => {
    vi.mocked(fetchMeta).mockResolvedValue({
      rules_version: localDe.rules_version,
      dataset_date: '2026-12-02',
      source_check: { status: 'ok', extractor: 'pypdf', checked: 148, unchecked: 0, changed: [] },
    });
    wrap();
    const line = await screen.findByTestId('rules-version');
    expect(line.textContent).toBe(
      'Regelstand: datapack-2026-12-02+a342edde / engine 0.1.0 · Quellen beim Start geprüft: alle 148 Passagen gefunden',
    );
  });

  it('warns when a cited passage was no longer found, in French too', async () => {
    await i18n.changeLanguage('fr-CH');
    vi.mocked(fetchMeta).mockResolvedValue({
      rules_version: 'datapack-2026-12-02+0badc0de / engine 0.1.0',
      source_check: { status: 'changed', extractor: 'pypdf', checked: 148, unchecked: 0, changed: [['D05_MAT_WINDOW'], ['D05_MAT_ONCE']] },
    });
    wrap();
    const line = await screen.findByTestId('rules-version');
    expect(line.textContent).toContain('Version des règles : datapack-2026-12-02+0badc0de / engine 0.1.0');
    expect(line.querySelector('[data-status="changed"]')!.textContent).toBe(
      'Source modifiée : 2 passages introuvables, les réponses concernées sont retenues',
    );
  });

  it('leaves the version out without a backend answer', async () => {
    vi.mocked(fetchMeta).mockRejectedValue(new Error('offline'));
    wrap();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('rules-version')).toBeNull();
    expect(screen.getByText(/Fiktive Daten/)).toBeTruthy();
  });

  it('validates the meta fields', () => {
    const m = parseMeta({ rules_version: 'x', dataset_date: '2026-12-02', source_check: { status: 'partial', extractor: null, checked: 1, unchecked: 147, changed: [] } });
    expect(m.rules_version).toBe('x');
    expect(m.source_check?.unchecked).toBe(147);
  });
});

describe('no product name in any recorded answer the app can show', () => {
  // Product names on the Swiss market (backend tests/test_sources_version.py BRANDS). Requests may name the product
  // the patient got (a booklet entry); a passage or answer text never does.
  const BRAND =
    /\b(Shingrix|Zostavax|Abrysvo|Arexvy|mResvia|Beyfortus|Boostrix|Adacel|Repevax|Revaxis|Comirnaty|Spikevax|Nuvaxovid|Prevenar|Vaxneuvance|Capvaxive|Pneumovax|Menveo|Nimenrix|MenQuadfi|Encepur|Ticovac|Vaxigrip|Efluelda|Fluarix|Influvac|Flucelvax|Fluad)/i;
  const dirs = ['src/features/results/fixtures/recorded', 'src/features/replay/recordings', '../contracts/examples', 'src/tests/fixtures'];
  const files = dirs.flatMap((d) => {
    try {
      return readdirSync(d, { recursive: true }).map(String).filter((f) => /decision\.json$|success\.json$/.test(f)).map((f) => join(d, f));
    } catch {
      return [];
    }
  });

  it('finds the recorded answers', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)('%s', (file) => {
    // every string of the answer: passages, reasons, labels, calculation steps and the question
    const texts: string[] = [];
    JSON.parse(readFileSync(file, 'utf8'), (_k, v) => {
      if (typeof v === 'string') texts.push(v);
      return v;
    });
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((q) => BRAND.test(q))).toEqual([]);
  });
});
