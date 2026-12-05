/**
 * STEP 3 results area (fork B): ResultsPanel, header, summary, safety banner, accordion, follow-up and lifecycle.
 * Most results are built by hand; the recorded-engine scenarios go through fork A's adapter (toAssessmentResult)
 * so the UI is checked against what the engine really sends.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n, { setLocale } from '../i18n';
import { toAssessmentResult } from '../lib/api/adapters';
import { SOURCE_CATALOGUE } from '../features/sources/catalogue';
import type { Decision, Question, VaccineId } from '../types/api';
import type { AssessmentResult, Dimension, DimensionResult, EvidenceRef, Tone, VaccineResult } from '../features/results/types';
import { ResultsPanel, type ResultsPanelProps } from '../features/results/components/ResultsPanel';
import { LifecycleStatus, type LifecycleView } from '../features/results/components/LifecycleStatus';
import { FollowUpPanel } from '../features/results/components/FollowUpPanel';
import neDecision from '../features/results/fixtures/recorded/ne-pneumococcal.de.decision.json';
import tbeDecision from '../features/results/fixtures/recorded/tbe-2008.de.decision.json';
import unknownDecision from '../features/results/fixtures/recorded/unknown-status.de.decision.json';
import zosterFr from '../features/results/fixtures/recorded/zoster-first-dose.fr.decision.json';
import zosterDe from '../features/results/fixtures/recorded/zoster-first-dose.de.decision.json';

// Fork D's explainer is tested on its own; here only what the panel hands it matters.
vi.mock('../features/patient-export/PatientExplainer', () => ({
  PatientExplainer: (p: { result: AssessmentResult | null; stale: boolean; demo: boolean }) => (
    <div data-testid="explainer" data-stale={String(p.stale)} data-demo={String(p.demo)} />
  ),
}));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

// ---------------------------------------------------------------------------------------------------------------
// Hand-built view models

function evidence(supports: Dimension, quote: string): EvidenceRef {
  return {
    key: `${supports}-${quote}`,
    source_id: 'D01',
    document_title: 'Schweizerischer Impfplan 2026',
    publisher: null,
    source_type: null,
    version: 'Stand Februar 2026',
    publication_date: null,
    effective_date: null,
    original_language: 'de',
    exact_excerpt: quote,
    page_number: 22,
    section_reference: '3.1 a',
    table_reference: null,
    row_key: null,
    source_url: null,
    quality: 'not_supplied',
    rule_id: 'test.rule',
    supports,
    kind: 'document',
  };
}

function dim(dimension: Dimension, value: string | null, labelKey: string, tone: Tone, extra: Partial<DimensionResult> = {}): DimensionResult {
  return {
    dimension,
    value,
    labelKey,
    tone,
    rule_id: null,
    open: false,
    reason: null,
    reasonLanguage: 'de',
    evidence: [],
    evidenceMissing: false,
    ...extra,
  };
}

function vaccine(id: VaccineId, extra: Partial<VaccineResult> = {}): VaccineResult {
  return {
    vaccine_id: id,
    evaluated: true,
    label: null,
    status: dim('status', 'booster_due', 'status.booster_due', 'attention', { reason: 'Letzte Dosis vor mehr als 10 Jahren.' }),
    recommendation: dim('recommendation', 'recommended', 'verdictValue.recommended', 'confirmed', {
      rule_id: 'rec.rule',
      reason: 'Empfohlen ab 65 Jahren.',
      evidence: [evidence('recommendation', 'Originalzitat zur Empfehlung')],
    }),
    pharmacy: dim('pharmacy', 'allowed', 'verdictValue.allowed', 'confirmed', {
      evidence: [evidence('pharmacy', 'Originalzitat zur Apotheke')],
    }),
    coverage_today: dim('coverage_today', 'covered_pharmacy', 'verdictValue.covered_pharmacy', 'confirmed', {
      evidence: [evidence('coverage_today', 'Originalzitat OKP heute')],
    }),
    coverage_2027: dim('coverage_2027', 'covered_pharmacy', 'verdictValue.covered_pharmacy', 'confirmed', {
      evidence: [evidence('coverage_2027', 'Originalzitat OKP 2027')],
    }),
    medical_order: null,
    next_due: { date: null, earliest: null, latest: null, overdue: null },
    calculation: [],
    conflicts: [],
    bucket: 'action_needed',
    hasRestriction: false,
    hasOpenInformation: false,
    ...extra,
  };
}

function notEvaluated(id: VaccineId): VaccineResult {
  return vaccine(id, {
    evaluated: false,
    status: null,
    recommendation: null,
    pharmacy: null,
    coverage_today: null,
    coverage_2027: null,
    bucket: 'not_evaluated',
  });
}

function makeResult(extra: Partial<AssessmentResult> = {}): AssessmentResult {
  return {
    assessment_id: 'dec-test-1',
    completeness: 'completed',
    assessment_date: '2026-12-05',
    evaluated_at: '2026-12-05T10:00:00.000Z',
    ruleset_version: 'datapack-2026-12-02 / engine 0.1.0',
    dataset_frozen_at: '2026-12-02',
    language: 'de',
    headline: 'Kopfzeile des Beurteilungsdienstes',
    disclaimer: 'Hinweis des Beurteilungsdienstes',
    vaccines: [vaccine('influenza', { label: 'Grippe (Influenza)' }), notEvaluated('rsv')],
    follow_up: null,
    coadministration: null,
    counts: { action_needed: 1, up_to_date: 0, needs_review: 0, other: 2, not_evaluated: 1 },
    input: { assessmentDate: '2026-12-05', canton: 'ZH', ageYears: 55, birthDate: null },
    demo: false,
    ...extra,
  };
}

/** A recorded engine answer through fork A's adapter. */
function fromRecording(decision: unknown, requested: VaccineId[], canton: string): AssessmentResult {
  const d = decision as Decision;
  return toAssessmentResult(d, {
    requested,
    catalogue: SOURCE_CATALOGUE,
    input: { assessmentDate: d.today, canton, ageYears: 60, birthDate: null },
  });
}

const DONE: LifecycleView = { state: 'completed', elapsedMs: 0, slow: false, error: null };

function renderPanel(props: Partial<ResultsPanelProps> = {}) {
  const handlers = {
    onRetry: vi.fn(),
    onCancel: vi.fn(),
    onReassess: vi.fn(),
    onEdit: vi.fn(),
    onNew: vi.fn(),
    onShowReplay: vi.fn(),
    onChangeDate: vi.fn(),
    onAnswer: vi.fn(),
  };
  const all: ResultsPanelProps = {
    lifecycle: DONE,
    result: makeResult(),
    stale: false,
    replay: false,
    submitted: null,
    extraAnswers: {},
    canRetry: true,
    ...handlers,
    ...props,
  };
  const utils = render(<ResultsPanel {...all} />);
  return { ...utils, handlers: { ...handlers, ...props } };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => setLocale('de-CH'));
});

// ---------------------------------------------------------------------------------------------------------------

describe('results header', () => {
  it('shows age, canton with code, assessment date, ruleset and a separate dataset date', () => {
    renderPanel();
    expect(screen.getByText(t('results.header.age'))).toBeInTheDocument();
    expect(screen.getByText('55')).toBeInTheDocument();
    expect(screen.getByText(`${t('cantons.ZH')} (ZH)`)).toBeInTheDocument();
    expect(screen.getByText(t('results.header.assessmentDate')).nextSibling).toHaveTextContent('5. Dezember 2026');
    expect(screen.getByText('datapack-2026-12-02 / engine 0.1.0')).toBeInTheDocument();
    expect(screen.getByText(t('results.header.datasetDate')).nextSibling).toHaveTextContent('2. Dezember 2026');
    expect(screen.getByText(t('results.validity.current'))).toBeInTheDocument();
    expect(screen.getByText('Kopfzeile des Beurteilungsdienstes')).toBeInTheDocument();
  });

  it('marks stale, incomplete and demo results, and passes stale/demo to the patient explanation', () => {
    const { rerender, handlers } = renderPanel({ stale: true });
    expect(screen.getByText(t('results.validity.stale'))).toBeInTheDocument();
    expect(screen.getByText(t('results.lifecycle.staleTitle'))).toBeInTheDocument();
    expect(screen.getByTestId('explainer')).toHaveAttribute('data-stale', 'true');
    const base = { ...handlers, lifecycle: DONE, stale: false, replay: false, submitted: null, extraAnswers: {}, canRetry: true };
    rerender(<ResultsPanel {...base} result={makeResult({ completeness: 'incomplete' })} />);
    expect(screen.getByText(t('results.validity.incomplete'))).toBeInTheDocument();
    rerender(<ResultsPanel {...base} result={makeResult({ demo: true })} />);
    expect(screen.getByText(t('results.validity.demo'))).toBeInTheDocument();
    expect(screen.getByTestId('explainer')).toHaveAttribute('data-demo', 'true');
  });

  it('"Beurteilung bearbeiten" and "Neue Beurteilung" call the page', async () => {
    const user = userEvent.setup();
    const { handlers } = renderPanel();
    await user.click(screen.getByRole('button', { name: t('results.actions.edit') }));
    await user.click(screen.getByRole('button', { name: t('results.actions.new') }));
    expect(handlers.onEdit).toHaveBeenCalledOnce();
    expect(handlers.onNew).toHaveBeenCalledOnce();
  });
});

describe('summary and not evaluated vaccines', () => {
  it('shows the counts per bucket, including others and not evaluated', () => {
    renderPanel();
    const summary = screen.getByRole('region', { name: t('results.summary.title') });
    // Each count is the <dd> right after the term (<dt>) that holds the label.
    const count = (label: string) => within(summary).getByText(label).closest('dt')!.nextElementSibling;
    expect(count(t('results.summary.action_needed'))).toHaveTextContent('1');
    expect(count(t('results.summary.up_to_date'))).toHaveTextContent('0');
    expect(within(summary).getByText(t('results.summary.other', { n: 2 }))).toBeInTheDocument();
    expect(within(summary).getByText(t('results.summary.not_evaluated', { n: 1 }))).toBeInTheDocument();
  });

  it('a vaccine missing from the answer is "not evaluated", never up to date', async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = screen.getByRole('article', { name: t('vaccines.rsv') });
    expect(within(row).getByText(t('results.notEvaluated'))).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { expanded: false }));
    expect(within(row).getByText(t('results.notEvaluatedBody'))).toBeInTheDocument();
    expect(within(row).queryByText(t('results.summary.up_to_date'))).not.toBeInTheDocument();
  });
});

describe('vaccine accordion', () => {
  it('rows start collapsed and expand with aria-expanded / aria-controls', async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = screen.getByRole('article', { name: 'Grippe (Influenza)' });
    const toggle = within(row).getByRole('button', { expanded: false });
    expect(toggle).toHaveAccessibleName(/Grippe \(Influenza\).*Auffrischung fällig/);
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(panel).not.toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toBeVisible();
    for (const key of ['results.dimension.status', 'results.dimension.recommendation', 'results.dimension.pharmacy']) {
      expect(within(panel).getByText(t(key))).toBeInTheDocument();
    }
    expect(within(panel).getByText(t('results.coverage.todayLabel', { date: '5. Dezember 2026' }))).toBeInTheDocument();
    expect(within(panel).getByText(t('results.coverage.from2027Label'))).toBeInTheDocument();
    // The 2027 cell is never presented as applying to the earlier assessment date.
    expect(within(panel).getByText(t('results.coverage.from2027Note', { date: '5. Dezember 2026' }))).toBeInTheDocument();
    expect(within(panel).getByText(t('results.medicalOrder.notSupplied'))).toBeInTheDocument();
    expect(within(panel).getByText(t('results.nextDueView.notDeterminable'))).toBeInTheDocument();
    expect(within(panel).getByText('Empfohlen ab 65 Jahren.')).toBeInTheDocument();
  });

  it('shows a rule id only as a folded technical reference after the reason and the sources button', async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = screen.getByRole('article', { name: 'Grippe (Influenza)' });
    await user.click(within(row).getByRole('button', { expanded: false }));
    const reason = within(row).getByText('Empfohlen ab 65 Jahren.');
    const reasonBlock = reason.closest('div')!;
    expect(reasonBlock.textContent).not.toContain('rec.rule');
    // No "Regel <id>" line any more.
    expect(within(row).queryByText(/^Regel /)).toBeNull();

    const id = within(row).getByText('rec.rule', { exact: true });
    const fold = id.closest('details')!;
    expect(fold).not.toHaveAttribute('open');
    expect(fold.querySelector('summary')).toHaveTextContent(t('results.ruleReference.details'));
    expect(within(fold).getByText(t('results.ruleReference.label'))).toBeInTheDocument();
    expect(within(fold).getByText(t('results.ruleReference.hint'))).toBeInTheDocument();
    const sources = within(row).getByRole('button', {
      name: t('results.sourcesButtonFor', { n: 1, conclusion: t('results.dimension.recommendation') }),
    });
    const after = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(reason, sources)).toBe(true);
    expect(after(sources, fold)).toBe(true);
    // Only the dimension that has a rule id gets the fold.
    expect(row.querySelectorAll('details')).toHaveLength(1);
  });

  it('"Quellen anzeigen" opens the drawer with that dimension\'s passage only', async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = screen.getByRole('article', { name: 'Grippe (Influenza)' });
    await user.click(within(row).getByRole('button', { expanded: false }));
    await user.click(
      within(row).getByRole('button', {
        name: t('results.sourcesButtonFor', { n: 1, conclusion: t('results.dimension.recommendation') }),
      }),
    );
    const drawer = row.querySelector('dialog')!;
    expect(drawer).toHaveAttribute('open');
    expect(within(drawer).getByText('Originalzitat zur Empfehlung', { exact: false })).toBeInTheDocument();
    expect(within(drawer).queryByText('Originalzitat zur Apotheke', { exact: false })).not.toBeInTheDocument();
  });

  it('a conclusion without a source passage is marked not authoritative', async () => {
    const user = userEvent.setup();
    const v = vaccine('tbe', {
      label: 'FSME',
      pharmacy: dim('pharmacy', 'allowed', 'verdictValue.allowed', 'confirmed', { evidenceMissing: true }),
    });
    renderPanel({ result: makeResult({ vaccines: [v] }) });
    const row = screen.getByRole('article', { name: 'FSME' });
    await user.click(within(row).getByRole('button', { expanded: false }));
    expect(within(row).getByText(t('results.notAuthoritative'))).toBeInTheDocument();
    expect(within(row).getByText(t('evidence.missing.title'))).toBeInTheDocument();
  });

  it('"Berechnung anzeigen" toggles the calculation panel', async () => {
    const user = userEvent.setup();
    renderPanel();
    const row = screen.getByRole('article', { name: 'Grippe (Influenza)' });
    await user.click(within(row).getByRole('button', { expanded: false }));
    const calc = within(row).getByRole('button', { name: t('results.showCalculation') });
    await user.click(calc);
    expect(within(row).getByRole('button', { name: t('results.hideCalculation') })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('recorded engine answers', () => {
  it('ne-pneumococcal: the pharmacy restriction and the medical order stand out in the safety banner', () => {
    renderPanel({ result: fromRecording(neDecision, ['pneumococcal'], 'NE') });
    const title = screen.getByText(t('results.safety.restrictionsTitle'));
    const banner = title.closest('div.flex')!.parentElement!;
    expect(banner).toHaveTextContent(t('results.dimension.pharmacy'));
    expect(banner).toHaveTextContent(t('results.dimension.medical_order'));
    // Never a global green "safe" state.
    expect(screen.queryByText(/sicher zu impfen|safe to vaccinate/i)).not.toBeInTheDocument();
  });

  it('tbe-2008: next_due is shown as supplied next to the status and never relabelled as overdue', () => {
    renderPanel({ result: fromRecording(tbeDecision, ['tbe'], 'BE') });
    const row = screen.getByRole('article', { name: 'FSME (Zeckenenzephalitis)' });
    expect(within(row).getByText(t('results.nextDueView.inRow'))).toBeInTheDocument();
    expect(within(row).getByText('20.05.2018')).toHaveAttribute('dateTime', '2018-05-20');
    expect(within(row).queryByText(t('results.nextDueView.overdue'))).not.toBeInTheDocument();
  });

  it('zoster fr: engine sentences are labelled with their language when it differs from the UI', async () => {
    const user = userEvent.setup();
    renderPanel({ result: fromRecording(zosterFr, ['herpes_zoster'], 'ZH') });
    const row = screen.getAllByRole('article')[0]!;
    await user.click(within(row).getByRole('button', { expanded: false }));
    expect(within(row).getAllByText(`(${t('results.engineLanguage.fr')})`).length).toBeGreaterThan(0);
    const reason = row.querySelector('[lang="fr"]');
    expect(reason).not.toBeNull();
  });

  it('zoster de in the German UI: no language label', async () => {
    const user = userEvent.setup();
    renderPanel({ result: fromRecording(zosterDe, ['herpes_zoster'], 'ZH') });
    const row = screen.getAllByRole('article')[0]!;
    await user.click(within(row).getByRole('button', { expanded: false }));
    expect(screen.queryByText(`(${t('results.engineLanguage.de')})`)).not.toBeInTheDocument();
  });
});

describe('follow-up panel', () => {
  const unknown = () => fromRecording(unknownDecision, ['influenza', 'covid19', 'tbe', 'herpes_zoster', 'dtp_booster', 'pneumococcal', 'meningococcal_acwy', 'rsv'], 'BE');

  it('a long option list (42 conditions) is filterable and sends the ticked values', async () => {
    const user = userEvent.setup();
    const result = unknown();
    const question = result.follow_up as Question;
    expect(question.options!.length).toBe(42);
    const onAnswer = vi.fn();
    render(<FollowUpPanel result={result} replay={false} onAnswer={onAnswer} />);

    const filter = screen.getByRole('searchbox', { name: t('followUp.search') });
    expect(screen.getByText(t('followUp.searchCount', { shown: 42, total: 42 }))).toBeInTheDocument();
    await user.type(filter, 'asthma');
    const asthma = question.options!.find((o) => o.value === 'asthma')!;
    const box = screen.getByRole('checkbox', { name: asthma.label });
    expect(screen.getAllByRole('checkbox').length).toBeLessThan(42);
    await user.click(box);
    await user.click(screen.getByRole('button', { name: t('followUp.applySelection', { n: 1 }) }));
    expect(onAnswer).toHaveBeenCalledWith(question, ['asthma'], asthma.label);
  });

  it('"None of these" sends an empty list; Unknown is noted, not sent, and stays distinct from unanswered', async () => {
    const user = userEvent.setup();
    const result = unknown();
    const onAnswer = vi.fn();
    render(<FollowUpPanel result={result} replay={false} onAnswer={onAnswer} />);
    expect(screen.getByText(t('followUp.unanswered'))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: t('followUp.unknown') }));
    expect(screen.getByText(t('followUp.unknownRecorded'))).toBeInTheDocument();
    expect(screen.queryByText(t('followUp.unanswered'))).not.toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: t('followUp.changeAnswer') }));
    await user.click(screen.getByRole('button', { name: t('followUp.noneOfThese') }));
    expect(onAnswer).toHaveBeenCalledWith(result.follow_up, [], t('followUp.noneOfThese'));
  });

  it('lists the open cells with the engine reason and what the answer can change, grouped by vaccine', () => {
    const result = unknown();
    render(<FollowUpPanel result={result} replay={false} onAnswer={vi.fn()} />);
    expect(screen.getAllByText(t('results.open'), { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByText(t('followUp.changes'))).toBeInTheDocument();
    expect(screen.getByText(t('followUp.verify'))).toBeInTheDocument();
  });

  it('is disabled in replay and while the result is stale', () => {
    const v = vaccine('influenza');
    const question: Question = { field: 'pregnant', text: 'Ist die Person schwanger?', options: [{ value: true, label: 'Ja' }, { value: false, label: 'Nein' }] };
    renderPanel({ result: makeResult({ vaccines: [v], follow_up: question, completeness: 'follow_up_required' }), stale: true });
    expect(screen.getByRole('button', { name: 'Ja' })).toBeDisabled();
    expect(screen.getByText(t('followUp.replayDisabled'))).toBeInTheDocument();
  });

  it('a date question gets a date field and validates it', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const question: Question = { field: 'due_date', text: 'Voraussichtlicher Geburtstermin?' };
    render(<FollowUpPanel result={makeResult({ follow_up: question })} replay={false} onAnswer={onAnswer} />);
    const input = screen.getByLabelText(new RegExp(`^${t('followUp.answerLabel')}`));
    expect(input).toHaveAttribute('type', 'date');
    await user.type(input, '2027-02-10');
    await user.click(screen.getByRole('button', { name: t('followUp.apply') }));
    expect(onAnswer).toHaveBeenCalledWith(question, '2027-02-10', '2027-02-10');
  });
});

describe('lifecycle', () => {
  const noop = () => {};
  const base = {
    stale: false,
    hasResult: false,
    canRetry: true,
    onRetry: noop,
    onCancel: noop,
    onReassess: noop,
    onShowReplay: noop,
    onChangeDate: noop,
  };

  it('while submitting: elapsed seconds, no percentage, cancel; the slow notice after the threshold', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const { rerender } = render(
      <LifecycleStatus {...base} onCancel={onCancel} lifecycle={{ state: 'submitting', elapsedMs: 12_400, slow: false, error: null }} />,
    );
    expect(screen.getByText(t('results.lifecycle.elapsed', { seconds: 12 }))).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('results.lifecycle.cancel') }));
    expect(onCancel).toHaveBeenCalledOnce();
    rerender(<LifecycleStatus {...base} lifecycle={{ state: 'submitting', elapsedMs: 31_000, slow: true, error: null }} />);
    expect(screen.getByText(t('results.lifecycle.slowTitle'))).toBeInTheDocument();
  });

  it('timeout offers a retry', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<LifecycleStatus {...base} onRetry={onRetry} lifecycle={{ state: 'timed_out', elapsedMs: 60_000, slow: true, error: { kind: 'timeout' } }} />);
    expect(screen.getByText(t('results.lifecycle.timeoutTitle'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('service unavailable: says so, offers retry and the labelled recording', () => {
    render(<LifecycleStatus {...base} lifecycle={{ state: 'failed', elapsedMs: 0, slow: false, error: { kind: 'unavailable' } }} />);
    expect(screen.getByText(t('results.notConnectedTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('replay.show') })).toBeInTheDocument();
  });

  it('malformed and server errors show our own text, never the server message', () => {
    const { rerender } = render(
      <LifecycleStatus {...base} lifecycle={{ state: 'failed', elapsedMs: 0, slow: false, error: { kind: 'malformed' } }} />,
    );
    expect(screen.getByText(t('results.lifecycle.malformedTitle'))).toBeInTheDocument();
    rerender(<LifecycleStatus {...base} lifecycle={{ state: 'failed', elapsedMs: 0, slow: false, error: { kind: 'server' } }} />);
    expect(screen.getByText(t('results.lifecycle.serverTitle'))).toBeInTheDocument();
  });

  it('cancelled state is shown with a retry', () => {
    render(<LifecycleStatus {...base} lifecycle={{ state: 'cancelled', elapsedMs: 0, slow: false, error: null }} />);
    expect(screen.getByText(t('results.lifecycle.cancelledTitle'))).toBeInTheDocument();
  });

  it('an unsupported assessment date (422 on today) shows no result and leads to section 3', async () => {
    const user = userEvent.setup();
    const { handlers } = renderPanel({
      lifecycle: { state: 'failed', elapsedMs: 0, slow: false, error: { kind: 'invalid_input', field: 'today' } },
    });
    expect(screen.getByText(t('results.lifecycle.unsupportedDateTitle'))).toBeInTheDocument();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: t('results.lifecycle.changeDate') }));
    expect(handlers.onChangeDate).toHaveBeenCalledOnce();
  });

  it('stale result: banner with "assess again", the result stays readable', async () => {
    const user = userEvent.setup();
    const { handlers } = renderPanel({ lifecycle: { ...DONE, state: 'stale' } });
    await user.click(screen.getByRole('button', { name: t('results.actions.reassess') }));
    expect(handlers.onReassess).toHaveBeenCalledOnce();
    expect(screen.getByRole('article', { name: 'Grippe (Influenza)' })).toBeInTheDocument();
  });

  it('idle without a result shows the empty text; replay hides the lifecycle and shows the recording', () => {
    const { rerender, handlers } = renderPanel({ lifecycle: { ...DONE, state: 'idle' }, result: null });
    expect(screen.getByText(t('results.empty'))).toBeInTheDocument();
    const base2 = { ...handlers, stale: false, submitted: null, extraAnswers: {}, canRetry: true };
    rerender(
      <ResultsPanel
        {...base2}
        lifecycle={{ state: 'failed', elapsedMs: 0, slow: false, error: { kind: 'unavailable' } }}
        result={makeResult({ demo: true })}
        replay
        replayNotice={<p>Aufzeichnung</p>}
      />,
    );
    expect(screen.queryByText(t('results.notConnectedTitle'))).not.toBeInTheDocument();
    expect(screen.getByText('Aufzeichnung')).toBeInTheDocument();
    expect(screen.getByText(t('results.validity.demo'))).toBeInTheDocument();
  });
});
