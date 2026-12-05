import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';
import i18n from '../i18n';
import { SAFETY_QUESTION_IDS, type RecordDraft, type SafetyQuestionId } from '../features/assessment/model';
import type { AssessmentFormValues } from '../features/assessment/schema';
import { BookletImagesProvider } from '../features/booklet/imageStore';
import { isClearlyReadable, RecordsTable } from '../features/records/RecordsTable';

beforeAll(async () => {
  await i18n.changeLanguage('en-CH');
});

function defaults(records: RecordDraft[]): AssessmentFormValues {
  return {
    historyMode: '',
    historyStatus: '',
    records,
    notes: [],
    birthDate: '',
    birthDateSource: 'manual',
    birthDateConfirmed: true,
    ageYears: '',
    assessmentDate: '2026-12-05',
    canton: '',
    safety: Object.fromEntries(SAFETY_QUESTION_IDS.map((id) => [id, ''])) as Record<SafetyQuestionId, string>,
    immunodeficiencySeverity: '',
    conditions: [],
    vaccines: [],
  };
}

function renderTable(ui: ReactNode, records: RecordDraft[] = []) {
  const ref: { form: UseFormReturn<AssessmentFormValues> | null } = { form: null };
  function Harness() {
    const form = useForm<AssessmentFormValues>({ defaultValues: defaults(records) });
    ref.form = form;
    return (
      <BookletImagesProvider>
        <FormProvider {...form}>{ui}</FormProvider>
      </BookletImagesProvider>
    );
  }
  render(<Harness />);
  return { records: () => ref.form!.getValues('records') };
}

let n = 0;
/** A record as a booklet reader would return it: read automatically, not confirmed. */
function extracted(overrides: Partial<RecordDraft> = {}, meta: Partial<RecordDraft['meta']> = {}): RecordDraft {
  n += 1;
  return {
    temporary_record_id: `rec_${n}`,
    vaccine_id: 'dtap_booster',
    original_vaccine_name: 'Boostrix',
    antigen_components: ['diphtheria', 'tetanus', 'pertussis'],
    administration_date: '2008-05-20',
    date_precision: 'exact',
    original_date_text: '20.05.2008',
    dose_annotation: null,
    source_page: 1,
    verification_status: 'needs_review',
    ...overrides,
    meta: {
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
      ...meta,
    },
  };
}

describe('RecordsTable, manual entry', () => {
  it('shows the empty-state sentence: no records is not proof of no vaccination', () => {
    renderTable(<RecordsTable variant="manual" />);
    expect(
      screen.getByText(
        'No vaccination records have been entered. This does not establish that the patient is unvaccinated.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps a year-only date as the year: "1977" is never turned into 1 January', async () => {
    const user = userEvent.setup();
    const form = renderTable(<RecordsTable variant="manual" />);
    await user.click(screen.getByRole('button', { name: 'Add vaccination record' }));
    await user.selectOptions(screen.getByLabelText(/Vaccine category/), 'dtap_booster');
    await user.click(screen.getByRole('radio', { name: 'Year only' }));
    await user.type(screen.getByLabelText(/Administration date/), '1977');
    await user.type(screen.getByLabelText('Vaccine name as recorded'), 'Tetanus');
    await user.click(screen.getByRole('button', { name: 'Add record' }));

    const [record] = form.records();
    expect(record).toBeDefined();
    expect(record!.administration_date).toBe('1977');
    expect(record!.date_precision).toBe('year');
    expect(record!.original_date_text).toBe('1977');
    expect(record!.meta.origin).toBe('manual');
    expect(record!.verification_status).toBe('verified');
    const table = screen.getByRole('table');
    expect(within(table).getByText('1977')).toBeInTheDocument();
    expect(within(table).getByText('Year only')).toBeInTheDocument();
    expect(within(table).queryByText(/01\.01\.1977/)).not.toBeInTheDocument();
  });

  it('does not save a year typed as an exact date, and allows an explicit unknown date', async () => {
    const user = userEvent.setup();
    const form = renderTable(<RecordsTable variant="manual" />);
    await user.click(screen.getByRole('button', { name: 'Add vaccination record' }));
    await user.selectOptions(screen.getByLabelText(/Vaccine category/), 'other');
    await user.type(screen.getByLabelText(/Administration date/), '1977');
    await user.click(screen.getByRole('button', { name: 'Add record' }));
    expect(screen.getByText(/Enter the date as DD\.MM\.YYYY/)).toBeInTheDocument();
    expect(form.records()).toHaveLength(0);

    await user.click(screen.getByRole('radio', { name: 'Unknown date' }));
    await user.click(screen.getByRole('button', { name: 'Add record' }));
    const [record] = form.records();
    expect(record!.date_precision).toBe('unknown');
    expect(record!.administration_date).toBeNull();
    expect(record!.vaccine_id).toBe('other');
  });
});

describe('RecordsTable, review', () => {
  it('shows a combination vaccine as one record with every antigen component', () => {
    renderTable(<RecordsTable variant="review" />, [
      extracted({
        original_vaccine_name: 'DiTePer + Polio',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis', 'polio'],
      }),
    ]);
    const table = screen.getByRole('table');
    expect(within(table).getByText('DiTePer + Polio')).toBeInTheDocument();
    expect(within(table).getByText('Components: Diphtheria, Tetanus, Pertussis (whooping cough), Poliomyelitis')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(2); // header + one record
  });

  it('bulk-confirms only clearly readable records', async () => {
    const user = userEvent.setup();
    const readable = extracted();
    const unclear = extracted({ original_vaccine_name: 'Encepur' }, { unclear: true, unclear_reason: 'smudged date' });
    const duplicate = extracted({ original_vaccine_name: 'Boostrix' }, { possible_duplicate_of: readable.temporary_record_id });
    const unidentified = extracted({ vaccine_id: null, verification_status: 'information_missing' });
    const undated = extracted({ administration_date: null, date_precision: 'unknown' });
    // From a page the reader read only once (reads < 2): otherwise clean, still never bulk-confirmed.
    const singleRead = extracted({ original_vaccine_name: 'FSME' }, { unclear: true, unclear_reason: 'booklet.singleRead' });
    expect([readable, unclear, duplicate, unidentified, undated, singleRead].map(isClearlyReadable)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);

    const form = renderTable(<RecordsTable variant="review" />, [readable, unclear, duplicate, unidentified, undated, singleRead]);
    // The app's own reason is translated; the reader's reason is shown as written.
    expect(screen.getByText('Unclear: Read only once, not cross-checked')).toBeInTheDocument();
    expect(screen.getByText('Unclear: smudged date')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm all clearly readable records (1)' }));
    const statuses = form.records().map((r) => [r.verification_status, r.meta.human_confirmed]);
    expect(statuses).toEqual([
      ['verified', true],
      ['needs_review', false],
      ['needs_review', false],
      ['information_missing', false],
      ['needs_review', false],
      ['needs_review', false],
    ]);
  });

  it('marks a corrected record as confirmed by the pharmacy and keeps the booklet text', async () => {
    const user = userEvent.setup();
    const form = renderTable(<RecordsTable variant="review" />, [extracted({ original_vaccine_name: 'Gardasil 9', vaccine_id: 'hpv', antigen_components: ['hpv'] })]);
    expect(screen.getByText('Read automatically, not yet confirmed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit record: Gardasil 9, 20.05.2008' }));
    await user.type(screen.getByLabelText('Dose information'), '1/2');
    await user.click(screen.getByRole('button', { name: 'Save and confirm' }));

    const [record] = form.records();
    expect(record!.meta.human_confirmed).toBe(true);
    expect(record!.verification_status).toBe('verified');
    expect(record!.dose_annotation).toBe('1/2');
    expect(record!.original_date_text).toBe('20.05.2008');
    expect(record!.original_vaccine_name).toBe('Gardasil 9');
    expect(screen.getByText('Confirmed by the pharmacy')).toBeInTheDocument();
  });

  it('shows a sticker expiry only as product expiry and a missing confidence as "review required"', async () => {
    const user = userEvent.setup();
    renderTable(<RecordsTable variant="review" />, [extracted({}, { expiry_date_text: '06.2011', section_heading: 'Influenza' })]);
    await user.click(screen.getByRole('button', { name: 'Show details: Boostrix, 20.05.2008' }));
    expect(screen.getByText('06.2011 (product expiry, not a vaccination date)')).toBeInTheDocument();
    expect(screen.getByText('No value supplied by the automatic reading: review required')).toBeInTheDocument();
    expect(screen.getByText(/“Influenza” \(shown only; not used to identify the vaccine\)/)).toBeInTheDocument();
  });

  it('keeps the manual table (section 1) and the review table (section 2) on one list', async () => {
    const user = userEvent.setup();
    const read = extracted();
    const form = renderTable(
      <>
        <RecordsTable variant="manual" />
        <RecordsTable variant="review" />
      </>,
      [read],
    );
    const [, addInReview] = screen.getAllByRole('button', { name: 'Add vaccination record' });
    await user.click(screen.getAllByRole('button', { name: 'Add vaccination record' })[0]!);
    await user.selectOptions(screen.getByLabelText(/Vaccine category/), 'tbe');
    await user.type(screen.getByLabelText(/Administration date/), '02.04.2020');
    await user.type(screen.getByLabelText('Vaccine name as recorded'), 'Encepur');
    await user.click(screen.getByRole('button', { name: 'Add record' }));
    expect(addInReview).toBeDefined();
    expect(form.records().map((r) => r.original_vaccine_name)).toEqual(['Boostrix', 'Encepur']);
    // The review table shows both; the manual table only its own record.
    const [manualTable, reviewTable] = screen.getAllByRole('table');
    expect(within(manualTable!).queryByText('Boostrix')).not.toBeInTheDocument();
    expect(within(reviewTable!).getByText('Encepur')).toBeInTheDocument();

    await user.click(within(reviewTable!).getByRole('button', { name: 'Confirm record: Boostrix, 20.05.2008' }));
    expect(form.records()[0]!.verification_status).toBe('verified');
    expect(form.records()[1]!.original_vaccine_name).toBe('Encepur');
  });

  it('removes a record only on request and can undo it', async () => {
    const user = userEvent.setup();
    const first = extracted();
    const dup = extracted({ source_page: 2 }, { possible_duplicate_of: first.temporary_record_id });
    const form = renderTable(<RecordsTable variant="review" />, [first, dup]);
    expect(screen.getByText('Possible duplicate of a record on page 1')).toBeInTheDocument();
    expect(form.records()).toHaveLength(2); // flagged, never removed automatically

    const detailButtons = screen.getAllByRole('button', { name: 'Show details: Boostrix, 20.05.2008' });
    await user.click(detailButtons[1]!);
    await user.click(screen.getByRole('button', { name: 'Remove this duplicate' }));
    expect(form.records()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(form.records()).toHaveLength(2);
    expect(form.records()[1]!.meta.possible_duplicate_of).toBe(first.temporary_record_id);
  });
});
