import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import type { Citation, Decision } from '../types/api';
import type { CalcStep, ConflictView, Dimension, EvidenceRef, NextDue } from '../features/results/types';
import { EvidenceItem } from '../features/results/components/EvidenceItem';
import { EvidenceList } from '../features/results/components/EvidenceList';
import { MissingEvidenceNotice } from '../features/results/components/MissingEvidenceNotice';
import { EvidenceDrawer } from '../features/results/components/EvidenceDrawer';
import { ConflictPanel } from '../features/results/components/ConflictPanel';
import { CalculationPanel } from '../features/results/components/CalculationPanel';
import conflictTi from '../features/results/fixtures/recorded/conflict-ti.de.decision.json';
import conflictWound from '../features/results/fixtures/recorded/conflict-dt-wound.de.decision.json';
import nePneumococcal from '../features/results/fixtures/recorded/ne-pneumococcal.de.decision.json';

/*
 * Fork C components against real engine output (fixtures/recorded, engine 7e51c7c with the data pack). The
 * citation -> EvidenceRef step below is a test stand-in for the adapter (lib/api/adapters.ts): it copies the
 * citation and sets kind from doc_id (T01 -> dataset_extract, RULE -> rule_text), nothing else.
 */

const tiDecision = conflictTi as unknown as Decision;
const woundDecision = conflictWound as unknown as Decision;
const neDecision = nePneumococcal as unknown as Decision;

function vaccine(decision: Decision, id: string) {
  const v = decision.vaccines.find((x) => x.vaccine === id);
  if (!v) throw new Error(`fixture has no ${id}`);
  return v;
}

let seq = 0;
function ref(c: Citation, supports: Dimension = 'pharmacy', overrides: Partial<EvidenceRef> = {}): EvidenceRef {
  seq += 1;
  return {
    key: `${c.doc_id}-${seq}`,
    source_id: c.doc_id,
    document_title: c.title,
    publisher: null,
    source_type: null,
    version: c.version || null,
    publication_date: null,
    effective_date: null,
    original_language: null,
    exact_excerpt: c.quote,
    page_number: c.page,
    section_reference: c.section ?? null,
    table_reference: null,
    row_key: null,
    source_url: c.url || null,
    quality: 'not_supplied',
    rule_id: null,
    supports,
    kind: c.doc_id === 'T01' ? 'dataset_extract' : c.doc_id === 'RULE' ? 'rule_text' : 'document',
    ...overrides,
  };
}

function conflictsOf(decision: Decision, id: string): ConflictView[] {
  return (vaccine(decision, id).conflicts ?? []).map((c) => ({
    winner: ref(c.winner),
    loser: ref(c.loser),
    precedence_rule: c.precedence_rule,
  }));
}

function stepsOf(decision: Decision, id: string): CalcStep[] {
  return vaccine(decision, id).calculation.map((s, i) => ({
    index: i + 1,
    label: s.step,
    value: s.value,
    rule_id: s.rule_id ?? null,
    evidence: [],
  }));
}

const NO_DUE: NextDue = { date: null, earliest: null, latest: null, overdue: null };

const neT01 = vaccine(neDecision, 'pneumococcal').pharmacy.citations.find((c) => c.doc_id === 'T01')!;
const woundD03 = vaccine(woundDecision, 'dtp_booster').conflicts![0]!.winner;

afterEach(async () => {
  vi.restoreAllMocks();
  cleanup(); // Unmount before switching the language back, so no update lands outside act().
  if (i18n.language !== 'de-CH') await i18n.changeLanguage('de-CH');
});

describe('EvidenceItem', () => {
  it('shows the passage verbatim under "Originaltext der Quelle", as plain text', () => {
    const tricky = '  Art. 12a «KLV» <b>nicht</b> & 2 × \n  zweite Zeile  ';
    render(
      <ul>
        <li>
          <EvidenceItem evidence={ref(woundD03)} />
        </li>
        <li>
          <EvidenceItem evidence={ref(woundD03, 'pharmacy', { exact_excerpt: tricky, original_language: 'fr' })} />
        </li>
      </ul>,
    );
    const quotes = document.querySelectorAll('blockquote');
    expect(quotes).toHaveLength(2);
    expect(quotes[0]!.textContent).toBe(woundD03.quote);
    expect(quotes[0]).toHaveAttribute('lang', 'de');
    expect(quotes[1]!.textContent).toBe(tricky);
    expect(quotes[1]).toHaveAttribute('lang', 'fr');
    expect(quotes[1]!.querySelector('b')).toBeNull();
    expect(screen.getAllByText('Originaltext der Quelle')).toHaveLength(2);
  });

  it('labels a T01 row as a dataset extract and RULE text as engine rule text, never as an original text', () => {
    render(<EvidenceItem evidence={ref(neT01)} />);
    expect(screen.getByText(i18n.t('evidence.datasetExtract'))).toBeInTheDocument();
    expect(screen.getByText('Datensatzauszug')).toBeInTheDocument();
    expect(screen.queryByText('Originaltext der Quelle')).toBeNull();
    // The row's cells are the quote, verbatim, including its mention of pharmaSuisse.
    expect(document.querySelector('blockquote')!.textContent).toBe(neT01.quote);

    const rule: Citation = { doc_id: 'RULE', title: 'Regel', version: '', page: null, quote: 'dtp.wound: 10 Jahre' };
    render(<EvidenceItem evidence={ref(rule)} />);
    expect(screen.getByText(i18n.t('evidence.ruleText'))).toBeInTheDocument();
  });

  it('shows "nicht angegeben" for details the engine did not supply and invents no page or version', () => {
    render(<EvidenceItem evidence={ref(neT01, 'pharmacy', { version: null })} />);
    const article = screen.getByRole('article');
    const page = within(article).getByText('Seite');
    expect(page.nextElementSibling).toHaveTextContent('nicht angegeben');
    expect(within(article).getByText('Zeile').nextElementSibling).toHaveTextContent('nicht angegeben');
    expect(within(article).getByText('Version der Quelle: nicht angegeben')).toBeInTheDocument();
    expect(article.textContent).not.toMatch(/Seite \d/);
  });

  it('shows the rule id last, as a folded technical reference, and nothing when there is none', () => {
    const { unmount } = render(<EvidenceItem evidence={ref(woundD03, 'status', { rule_id: 'dtp.wound' })} />);
    const article = screen.getByRole('article');
    const id = within(article).getByText('dtp.wound', { exact: true });
    const fold = id.closest('details')!;
    expect(fold.querySelector('summary')).toHaveTextContent('Technische Details');
    expect(within(fold).getByText('Technische Referenz des Beurteilungsdienstes')).toBeInTheDocument();
    // Not among the source's own details (page, section, …) and after the passage.
    expect(article.querySelector('dl')!.textContent).not.toMatch(/dtp\.wound|Regel/);
    expect(article.querySelector('blockquote')!.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(article.lastElementChild).toBe(fold);
    unmount();

    render(<EvidenceItem evidence={ref(woundD03, 'status')} />);
    expect(screen.getByRole('article').querySelector('details')).toBeNull();
  });

  it('renders an empty passage as "Keine Textstelle geliefert." without a quote block', () => {
    // T01 'National_2027!B5' arrives with quote '' and url '' in the recordings.
    const empty: Citation = { doc_id: 'T01', title: neT01.title, version: neT01.version, page: null, section: 'National_2027!B5', quote: '', url: '' };
    render(<EvidenceItem evidence={ref(empty)} />);
    expect(screen.getByText('Keine Textstelle geliefert.')).toBeInTheDocument();
    expect(document.querySelector('blockquote')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('renders no link for a URL that is not https', () => {
    for (const url of ['http://www.bag.admin.ch/x.pdf', 'javascript:alert(1)', 'data:text/html,hi', 'not a url', '', null]) {
      const { unmount } = render(<EvidenceItem evidence={ref(woundD03, 'pharmacy', { source_url: url })} />);
      expect(screen.queryByRole('link'), String(url)).toBeNull();
      unmount();
    }
  });

  it('renders an approved https link that opens only when clicked, in a new window without opener', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<EvidenceItem evidence={ref(woundD03)} />);
    const link = screen.getByRole('link', { name: /Offizielle Quelle öffnen/ });
    expect(link).toHaveAttribute('href', woundD03.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAccessibleName(/öffnet in neuem Fenster/);
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector('iframe, embed, object')).toBeNull();
  });
});

describe('EvidenceList and MissingEvidenceNotice', () => {
  it('warns when no passage supports a conclusion, with the verification pathway', () => {
    render(<EvidenceList evidence={[]} />);
    expect(screen.getByText('Keine Quellenangabe für diese Aussage')).toBeInTheDocument();
    expect(screen.getByText(/nicht als belegt/)).toBeInTheDocument();
    expect(screen.getByText(/«Referenzquellen»/)).toBeInTheDocument();
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('names the conclusion that lacks a source', () => {
    render(<MissingEvidenceNotice conclusion="Impfbefugnis in der Apotheke" />);
    expect(screen.getByText(/«Impfbefugnis in der Apotheke»/)).toBeInTheDocument();
  });

  it('lists the references in the order supplied', () => {
    const items = vaccine(neDecision, 'pneumococcal').pharmacy.citations.map((c) => ref(c));
    render(<EvidenceList evidence={items} />);
    const titles = screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));
    expect(titles).toEqual(items.map((e) => `${e.source_id}: ${e.document_title}`));
  });
});

describe('ConflictPanel', () => {
  it('shows both passages, marks the engine winner as applied and shows the engine precedence', () => {
    render(<ConflictPanel conflicts={conflictsOf(tiDecision, 'influenza')} />);
    expect(screen.getByRole('region', { name: 'Widersprüchliche Quellen' })).toBeInTheDocument();
    const winner = screen.getByTestId('conflict-winner');
    const loser = screen.getByTestId('conflict-loser');
    expect(within(winner).getByText('Vom Beurteilungsdienst angewendet')).toBeInTheDocument();
    expect(within(winner).getByRole('article')).toHaveAccessibleName(/^D03:/);
    expect(within(loser).getByText('Nicht angewendet')).toBeInTheDocument();
    expect(within(loser).getByRole('article')).toHaveAccessibleName(/^T01:/);
    // Both versions are visible.
    expect(within(winner).getByText(/publiziert 24\.06\.2026/)).toBeInTheDocument();
    expect(within(loser).getByText(/Stand 02\.12\.2026/)).toBeInTheDocument();
    expect(screen.getByText('Die höherrangige Quelle geht vor.')).toBeInTheDocument();
    expect(screen.getByText('Kennung: lex_superior')).toBeInTheDocument();
    expect(screen.getByText(/nicht diese Anwendung/)).toBeInTheDocument();
  });

  it('keeps a very short losing quote (a heading only) verbatim', () => {
    render(<ConflictPanel conflicts={conflictsOf(woundDecision, 'dtp_booster')} />);
    const loser = screen.getByTestId('conflict-loser');
    expect(loser.querySelector('blockquote')!.textContent).toBe('Tetanus-Prophylaxe bei Verletzungen:');
  });

  it('shows an unknown precedence identifier exactly as given', () => {
    const [c] = conflictsOf(tiDecision, 'influenza');
    render(<ConflictPanel conflicts={[{ ...c!, precedence_rule: 'lex_posterior_2027' }]} />);
    expect(screen.getByText('lex_posterior_2027')).toBeInTheDocument();
    expect(screen.queryByText('Die höherrangige Quelle geht vor.')).toBeNull();
  });

  it('renders nothing without engine conflicts, even when a T01 quote mentions a pharmaSuisse disagreement', () => {
    const v = vaccine(neDecision, 'pneumococcal');
    expect(v.conflicts).toEqual([]);
    expect(neT01.quote).toMatch(/pharmaSuisse/);
    const { container } = render(<ConflictPanel conflicts={conflictsOf(neDecision, 'pneumococcal')} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('CalculationPanel', () => {
  it('renders the engine steps in order, values exactly as given, and computes nothing', () => {
    const steps = stepsOf(woundDecision, 'dtp_booster');
    render(<CalculationPanel steps={steps} nextDue={{ ...NO_DUE, date: '2024-09-07' }} missing={false} />);
    const items = within(screen.getByRole('list', { name: 'Berechnungsschritte' })).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    items.forEach((li, i) => {
      expect(li).toHaveTextContent(`Schritt ${i + 1}`);
      expect(within(li).getByText(steps[i]!.label)).toBeInTheDocument();
      expect(within(li).getByText(steps[i]!.value)).toBeInTheDocument();
    });
    // An engine display oddity is shown as given, not corrected.
    expect(screen.getByText('Dosen: ja; vollständig: ja')).toBeInTheDocument();
    // Rule ids are not part of the steps: they sit in one "Technische Details" fold after the result, per step.
    for (const li of items) expect(li.textContent).not.toMatch(/dtp\.table4|dtp\.wound|Regel/);
    const id = screen.getByText('dtp.table4', { exact: true });
    const fold = id.closest('details')!;
    expect(fold.querySelector('summary')).toHaveTextContent('Technische Details');
    expect(within(fold).getByText('Technische Referenz des Beurteilungsdienstes')).toBeInTheDocument();
    expect(id.previousElementSibling).toHaveTextContent('Schritt 2');
    expect(within(fold).getByText('dtp.wound', { exact: true }).previousElementSibling).toHaveTextContent('Schritt 3');
    expect(within(fold).queryByText('Schritt 1')).toBeNull();
    expect(
      screen.getByTestId('calculation-result').compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const result = screen.getByTestId('calculation-result');
    expect(result).toHaveTextContent('Nächstes Datum: 07.09.2024');
    // Every date on screen is one the engine supplied: no derived date appears.
    const supplied = new Set([...steps.flatMap((s) => s.value.match(/\d{2}\.\d{2}\.\d{4}/g) ?? []), '07.09.2024', '05.12.2026']);
    const shown = document.body.textContent!.match(/\d{2}\.\d{2}\.\d{4}/g) ?? [];
    expect(shown.length).toBeGreaterThan(0);
    for (const d of shown) expect(supplied, d).toContain(d);
  });

  it('says so when the engine supplied no calculation', () => {
    render(<CalculationPanel steps={[]} nextDue={NO_DUE} missing={false} />);
    expect(screen.getByText('Der Beurteilungsdienst hat für diese Impfung keine Berechnung geliefert.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByTestId('calculation-result')).toBeNull();
  });

  it('shows partial dates as given, the window, overdue, and the missing-information notice', () => {
    const steps = stepsOf(tiDecision, 'influenza');
    render(<CalculationPanel steps={steps} nextDue={{ date: '2019', earliest: '2026-09-01', latest: '2027-01-31', overdue: true }} missing />);
    const result = screen.getByTestId('calculation-result');
    expect(result).toHaveTextContent('Nächstes Datum: 2019');
    expect(result).toHaveTextContent('Zeitraum: 01.09.2026 bis 31.01.2027');
    expect(result).toHaveTextContent('Überfällig');
    expect(screen.getByText(/^Angaben fehlen:/)).toBeInTheDocument();
  });

  it('says there is no next date when the engine sent none', () => {
    render(<CalculationPanel steps={stepsOf(tiDecision, 'pneumococcal')} nextDue={NO_DUE} missing={false} />);
    expect(screen.getByTestId('calculation-result')).toHaveTextContent('Der Beurteilungsdienst hat kein nächstes Datum geliefert.');
  });

  it('lists a step’s own sources behind a toggle', async () => {
    const user = userEvent.setup();
    const [first] = stepsOf(woundDecision, 'dtp_booster');
    render(<CalculationPanel steps={[{ ...first!, evidence: [ref(woundD03, 'status')] }]} nextDue={NO_DUE} missing={false} />);
    const toggle = screen.getByRole('button', { name: 'Quelle zu diesem Schritt anzeigen (1)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('article')).toHaveAccessibleName(/^D03:/);
  });
});

describe('EvidenceDrawer', () => {
  function Harness({ evidence }: { evidence: EvidenceRef[] }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Quellen anzeigen
        </button>
        <EvidenceDrawer
          open={open}
          onClose={() => setOpen(false)}
          title="Quellen: Pneumokokken"
          dimensionLabel="Impfbefugnis in der Apotheke"
          evidence={evidence}
        />
      </>
    );
  }
  const dialogEl = () => document.querySelector('dialog')!;

  it('opens with a header naming the conclusion the sources support', async () => {
    const user = userEvent.setup();
    const items = vaccine(neDecision, 'pneumococcal').pharmacy.citations.map((c) => ref(c));
    render(<Harness evidence={items} />);
    expect(dialogEl()).not.toHaveAttribute('open');
    await user.click(screen.getByRole('button', { name: 'Quellen anzeigen' }));
    expect(dialogEl()).toHaveAttribute('open');
    expect(dialogEl()).toHaveAccessibleName('Quellen: Pneumokokken');
    expect(dialogEl()).toHaveAccessibleDescription('Diese Quellen stützen: Impfbefugnis in der Apotheke');
    expect(within(dialogEl()).getAllByRole('article')).toHaveLength(items.length);
    // The surrounding header already names the conclusion: no per-item "supports" line.
    expect(within(dialogEl()).queryByText('Stützt')).toBeNull();
  });

  it('closes on Esc and from the close button, and returns focus to the opener', async () => {
    const user = userEvent.setup();
    render(<Harness evidence={[ref(neT01)]} />);
    const opener = screen.getByRole('button', { name: 'Quellen anzeigen' });
    await user.click(opener);
    fireEvent(dialogEl(), new Event('cancel', { cancelable: true }));
    expect(dialogEl()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();

    await user.click(opener);
    await user.click(within(dialogEl()).getByRole('button', { name: i18n.t('common.close') }));
    expect(dialogEl()).not.toHaveAttribute('open');
    expect(opener).toHaveFocus();
  });

  it('shows the missing-evidence warning when it has no passages', async () => {
    const user = userEvent.setup();
    render(<Harness evidence={[]} />);
    await user.click(screen.getByRole('button', { name: 'Quellen anzeigen' }));
    expect(within(dialogEl()).getByText('Keine Quellenangabe für diese Aussage')).toBeInTheDocument();
  });

  it('follows the UI language', async () => {
    await i18n.changeLanguage('fr-CH');
    const user = userEvent.setup();
    render(<Harness evidence={[ref(woundD03)]} />);
    await user.click(screen.getByRole('button', { name: 'Quellen anzeigen' }));
    expect(within(dialogEl()).getByText('Texte original de la source')).toBeInTheDocument();
    // The passage itself is not translated.
    expect(dialogEl().querySelector('blockquote')!.textContent).toBe(woundD03.quote);
  });
});
