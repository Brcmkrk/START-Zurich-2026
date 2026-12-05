/**
 * Source catalogue (spec section 8) merged with /api/meta, the https + host allowlist for links, and the demo adapter
 * that only ever replays recorded engine answers when explicitly allowed.
 */
import { describe, expect, it } from 'vitest';
import { SOURCE_CATALOGUE, SOURCE_IDS, isApprovedSourceUrl, mergeCatalogue } from '../features/sources/catalogue';
import {
  DemoUnavailableError,
  demoAllowed,
  demoAssessmentResult,
  demoModeFromEnv,
  loadDemoScenarios,
  matchScenario,
  postDemoAssessment,
  replayScenario,
} from '../lib/api/mockAssessment';
import i18n from '../i18n';
import meta from '../features/results/fixtures/recorded/meta.json';
import tbeRequest from '../features/results/fixtures/recorded/tbe-2008.request.json';
import type { DecideRequest } from '../types/api';

describe('SOURCE_CATALOGUE', () => {
  it('lists D01-D05 and T01 with the metadata of the specification', () => {
    expect(Object.keys(SOURCE_CATALOGUE)).toEqual([...SOURCE_IDS]);
    expect(SOURCE_CATALOGUE.D01).toMatchObject({
      title: 'Schweizerischer Impfplan 2026',
      publisher: 'BAG / EKIF',
      version: 'Stand Februar 2026',
      source_type: 'official_recommendation',
      original_language: 'de',
      pages: 50,
    });
    expect(SOURCE_CATALOGUE.D02).toMatchObject({ publisher: 'BAG', effective_date: '2027-01-01', source_type: 'legal_reference', pages: 21 });
    expect(SOURCE_CATALOGUE.D03).toMatchObject({ publication_date: '2026-06-24', source_type: 'commentary', pages: 7 });
    expect(SOURCE_CATALOGUE.D04).toMatchObject({ publisher: 'pharmaSuisse', source_type: 'industry_overview', pages: 1 });
    expect(SOURCE_CATALOGUE.D05).toMatchObject({ publisher: 'BAG / EKIF', publication_date: '2026-09-29', source_type: 'bulletin' });
    expect(SOURCE_CATALOGUE.T01).toMatchObject({ source_type: 'dataset', original_language: 'en', urls: [] });
  });

  it('has a purpose text for every source in all three languages', () => {
    for (const e of Object.values(SOURCE_CATALOGUE)) {
      for (const lng of ['de-CH', 'fr-CH', 'en-CH']) expect(i18n.exists(e.purposeKey!, { lng }), `${e.purposeKey} ${lng}`).toBe(true);
    }
  });
});

describe('mergeCatalogue', () => {
  it("adds the engine's publisher and https links from /api/meta; an empty url adds nothing", () => {
    const merged = mergeCatalogue(meta);
    expect(merged.T01!.publisher).toBe('START Global, aus kantonalem Recht und pharmaSuisse');
    expect(merged.T01!.urls).toEqual([]);
    expect(merged.D01!.urls).toContain('https://www.bag.admin.ch/de/schweizerischer-impfplan');
    expect(merged.D01!.title).toBe('Schweizerischer Impfplan 2026');
    expect(SOURCE_CATALOGUE.T01!.publisher).toBe('START Global, based on cantonal law and pharmaSuisse'); // not mutated
  });

  it('adds a source the catalogue does not know, and ignores entries that are not sources', () => {
    const merged = mergeCatalogue({
      sources: [{ doc_id: 'D06', title: 'New source', url: 'https://www.admin.ch/x' }, { title: 'no id' }, 'junk', null],
    });
    expect(merged.D06).toMatchObject({ source_id: 'D06', title: 'New source', urls: ['https://www.admin.ch/x'], purposeKey: null });
    expect(Object.keys(merged)).toEqual([...SOURCE_IDS, 'D06']);
    expect(mergeCatalogue(null)).toEqual(SOURCE_CATALOGUE);
  });

  it('never takes a non-https link into the allowlist', () => {
    const merged = mergeCatalogue({ sources: [{ doc_id: 'D01', url: 'http://insecure.example/x' }, { doc_id: 'D02', url: 'javascript:alert(1)' }] });
    expect(isApprovedSourceUrl('https://insecure.example/x', merged)).toBe(false);
    expect(merged.D01!.urls.every((u) => u.startsWith('https://'))).toBe(true);
  });
});

describe('isApprovedSourceUrl', () => {
  const catalogue = mergeCatalogue(meta);
  it('accepts https links on catalogue hosts', () => {
    expect(isApprovedSourceUrl('https://www.bag.admin.ch/dam/de/sd-web/x.pdf#page=24', catalogue)).toBe(true);
    expect(isApprovedSourceUrl('https://pharmasuisse.org/de/x', catalogue)).toBe(true);
  });
  it('rejects other schemes, other hosts, look-alikes and non-URLs', () => {
    for (const url of [
      'http://www.bag.admin.ch/x',
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://www.ne.ch/sites/default/files/x.pdf',
      'https://www.bag.admin.ch.evil.example/x',
      'https://evil.example/?u=https://www.bag.admin.ch',
      '',
      '<runtime>',
      '/api/meta',
      null,
      undefined,
    ]) {
      expect(isApprovedSourceUrl(url, catalogue), String(url)).toBe(false);
    }
  });
});

describe('development demo adapter', () => {
  it('is enabled from the environment only in a development build with VITE_DEMO_MODE=true', () => {
    expect(demoModeFromEnv({ DEV: true, PROD: false, VITE_DEMO_MODE: 'true' })).toBe(true);
    expect(demoModeFromEnv({ DEV: true, PROD: false, VITE_DEMO_MODE: '1' })).toBe(false);
    expect(demoModeFromEnv({ DEV: true, PROD: false })).toBe(false);
    expect(demoModeFromEnv({ DEV: false, PROD: true, VITE_DEMO_MODE: 'true' })).toBe(false);
    expect(demoModeFromEnv({ DEV: true, PROD: true, VITE_DEMO_MODE: 'true' })).toBe(false);
    expect(demoAllowed('explicit', { PROD: true })).toBe(true);
    expect(demoAllowed('env', { PROD: true, VITE_DEMO_MODE: 'true' })).toBe(false);
  });

  it('fails closed: no demo answer from the environment in production', async () => {
    await expect(
      postDemoAssessment(tbeRequest as DecideRequest, { trigger: 'env', env: { PROD: true, VITE_DEMO_MODE: 'true' } }),
    ).rejects.toBeInstanceOf(DemoUnavailableError);
  });

  it('loads every recorded scenario and finds the one recorded for exactly these facts', async () => {
    const scenarios = await loadDemoScenarios();
    expect(scenarios.length).toBeGreaterThanOrEqual(14);
    expect(matchScenario(scenarios, tbeRequest as DecideRequest)?.id).toBe('tbe-2008');
    const zosterFr = scenarios.find((s) => s.id === 'zoster-first-dose' && s.language === 'fr')!;
    expect(matchScenario(scenarios, { ...zosterFr.request, language: 'fr' })?.decision.language).toBe('fr');
    expect(matchScenario(scenarios, { patient: { canton: 'GE', age_years: 30, history: [] } })).toBeNull();
  });

  it('answers unknown facts with the replay recording, always flagged demo', async () => {
    const scenario = await postDemoAssessment({ patient: { canton: 'GE', age_years: 30, history: [] } }, { trigger: 'explicit' });
    expect(scenario.id).toBe(replayScenario().id);
    const result = demoAssessmentResult(scenario, SOURCE_CATALOGUE);
    expect(result.demo).toBe(true);
    expect(result.input.canton).toBe(scenario.request.patient.canton); // the recording's own facts, not the form's
  });

  it('respects an abort', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(postDemoAssessment(tbeRequest as DecideRequest, { trigger: 'explicit', signal: ac.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
