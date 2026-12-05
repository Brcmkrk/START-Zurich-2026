import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FormProvider, useForm } from 'react-hook-form';
import i18n from '../i18n';
import { missingRequired, ReviewSection } from '../features/assessment/ReviewSection';
import { emptyAssessment, type AssessmentFormValues } from '../features/assessment/schema';
import { ESSENTIAL_SAFETY_QUESTIONS, type RecordDraft, type RecordMeta } from '../features/assessment/model';

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

function meta(overrides: Partial<RecordMeta> = {}): RecordMeta {
  return {
    origin: 'extracted',
    extraction_source: 'demo',
    human_confirmed: false,
    image_id: null,
    expiry_date_text: null,
    note: null,
    lot: null,
    confidence: null,
    extracted_text: null,
    region: null,
    section_heading: null,
    unclear: false,
    unclear_reason: null,
    alternatives: [],
    possible_duplicate_of: null,
    ...overrides,
  };
}

function record(id: string, overrides: Partial<RecordDraft> = {}): RecordDraft {
  return {
    temporary_record_id: id,
    vaccine_id: 'dtap_booster',
    original_vaccine_name: 'dT',
    antigen_components: ['diphtheria', 'tetanus'],
    administration_date: '2015-06-10',
    date_precision: 'exact',
    original_date_text: '10.06.2015',
    dose_annotation: null,
    source_page: 1,
    verification_status: 'needs_review',
    meta: meta(),
    ...overrides,
  };
}

function Harness({ values, children }: { values: AssessmentFormValues; children: ReactNode }) {
  const form = useForm<AssessmentFormValues>({ defaultValues: values });
  return (
    <FormProvider {...form}>
      <form>{children}</form>
    </FormProvider>
  );
}

function renderReview(values: AssessmentFormValues, props: Partial<Parameters<typeof ReviewSection>[0]> = {}) {
  const onGoTo = vi.fn();
  render(
    <Harness values={values}>
      <ReviewSection pending={false} serviceUnavailable={false} onGoTo={onGoTo} {...props} />
    </Harness>,
  );
  return { onGoTo };
}

describe('ReviewSection (section 5)', () => {
  it('lists what is missing as required, and goes to the field', async () => {
    const user = userEvent.setup();
    const { onGoTo } = renderReview(emptyAssessment());
    const missing = missingRequired(emptyAssessment());
    // history availability, birth date or age, canton, and the five essential questions
    expect(missing.map((m) => m.path)).toEqual([
      'historyStatus',
      'birthDate',
      'canton',
      ...ESSENTIAL_SAFETY_QUESTIONS.map((id) => `safety.${id}`),
    ]);
    const alert = screen.getByText(t('review.missingTitle', { count: missing.length })).closest('[role]') ?? document.body;
    await user.click(within(alert as HTMLElement).getByRole('button', { name: t('patient.canton.label') }));
    expect(onGoTo).toHaveBeenCalledWith('canton', 3);
    expect(screen.getByRole('button', { name: t('review.submit') })).toBeInTheDocument();
  });

  it('counts verified records and records that need review; never as one number', () => {
    const values = emptyAssessment();
    values.records = [
      record('a', { verification_status: 'verified', meta: meta({ human_confirmed: true }) }),
      record('b'),
      record('c'),
      record('d', { vaccine_id: null, verification_status: 'unreadable', administration_date: null, date_precision: 'unknown' }),
    ];
    renderReview(values);
    expect(screen.getByText(t('review.recordCounts', { verified: 1, needsReview: 2 }))).toBeInTheDocument();
    expect(screen.getByText(t('review.unresolvedTitle'))).toBeInTheDocument();
  });

  it('says which entries the contract cannot carry yet (year-only date, answers without a field)', () => {
    const values = emptyAssessment();
    values.records = [
      record('y', {
        vaccine_id: 'dtap_booster',
        original_vaccine_name: 'Tetanus',
        administration_date: '1977',
        date_precision: 'year',
        original_date_text: '1977',
      }),
    ];
    values.safety.severe_vaccine_reaction = 'no';
    renderReview(values);
    const summary = screen.getByText(t('review.unsentTitle', { count: 2 }));
    expect(summary).toBeInTheDocument();
    const details = summary.closest('details')!;
    expect(within(details).getByText(/Tetanus, 1977/)).toBeInTheDocument();
    expect(within(details).getByText(t('review.safety.severe_vaccine_reaction'))).toBeInTheDocument();
  });

  it('shows Unknown answers as Unknown, not as missing', () => {
    const values = emptyAssessment();
    for (const id of ESSENTIAL_SAFETY_QUESTIONS) values.safety[id] = 'unknown';
    renderReview(values);
    expect(missingRequired(values).some((m) => m.path.startsWith('safety.'))).toBe(false);
    // Each answer reads "Unknown" once, as the marked tag (text, not colour only), not "Unknown Unknown".
    expect(screen.getAllByText(t('review.tag.unknown')).length).toBe(ESSENTIAL_SAFETY_QUESTIONS.length);
    expect(screen.queryByText(t('review.notAnswered'))).not.toBeInTheDocument();
  });

  it('is honest when the assessment service is not connected: no results, entries kept', () => {
    renderReview(emptyAssessment(), { serviceUnavailable: true });
    expect(screen.getByText(t('review.serviceUnavailableTitle'))).toBeInTheDocument();
    expect(screen.queryByText(t('results.recommended'))).not.toBeInTheDocument();
  });
});
