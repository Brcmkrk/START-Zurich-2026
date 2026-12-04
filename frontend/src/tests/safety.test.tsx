import { useState, type ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../i18n';
import { SAFETY_QUESTION_IDS, type BookletNote, type SafetyQuestionId } from '../features/assessment/model';
import type { AssessmentFormValues } from '../features/assessment/schema';
import { AnswerControl } from '../features/safety/AnswerControl';
import { SAFETY_QUESTIONS } from '../features/safety/questions';
import { SafetySection } from '../features/safety/SafetySection';

beforeAll(async () => {
  await i18n.changeLanguage('en-CH');
});

/** Local defaults: nothing answered. */
function defaults(overrides: Partial<AssessmentFormValues> = {}): AssessmentFormValues {
  return {
    historyMode: '',
    historyStatus: '',
    records: [],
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
    ...overrides,
  };
}

function renderWithForm(ui: ReactNode, values: Partial<AssessmentFormValues> = {}) {
  const ref: { form: UseFormReturn<AssessmentFormValues> | null } = { form: null };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Harness() {
    const form = useForm<AssessmentFormValues>({ defaultValues: defaults(values) });
    ref.form = form;
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>{ui}</FormProvider>
      </QueryClientProvider>
    );
  }
  render(<Harness />);
  return { values: () => ref.form!.getValues() };
}

function questionGroup(name: RegExp) {
  return screen.getByRole('group', { name });
}

describe('AnswerControl', () => {
  function Controlled({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return (
      <>
        <AnswerControl
          id="q"
          name="q"
          legend="Question"
          options={[
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
            { value: 'unknown', label: 'Unknown' },
          ]}
          value={value}
          onChange={setValue}
        />
        <output data-testid="value">{value === '' ? '(unanswered)' : value}</output>
      </>
    );
  }

  it('keeps not answered, "Unknown" and "No" as three different states', async () => {
    const user = userEvent.setup();
    render(<Controlled initial="" />);
    const group = screen.getByRole('group', { name: 'Question' });
    for (const radio of within(group).getAllByRole('radio')) expect(radio).not.toBeChecked();
    expect(within(group).getByText('Not answered')).toBeInTheDocument();
    expect(screen.getByTestId('value')).toHaveTextContent('(unanswered)');

    await user.click(within(group).getByRole('radio', { name: 'Unknown' }));
    expect(screen.getByTestId('value')).toHaveTextContent('unknown');
    expect(within(group).getByRole('radio', { name: 'Unknown' })).toBeChecked();
    expect(within(group).getByRole('radio', { name: 'No' })).not.toBeChecked();
    expect(within(group).queryByText('Not answered')).not.toBeInTheDocument();

    await user.click(within(group).getByRole('radio', { name: 'No' }));
    expect(screen.getByTestId('value')).toHaveTextContent('no');
    expect(within(group).getByRole('radio', { name: 'Unknown' })).not.toBeChecked();
  });
});

describe('SafetySection', () => {
  it('asks the essential questions with nothing preselected and stores each answer separately', async () => {
    const user = userEvent.setup();
    const form = renderWithForm(<SafetySection />);
    const pregnancy = questionGroup(/Pregnancy: is the person pregnant\?/);
    for (const radio of within(pregnancy).getAllByRole('radio')) expect(radio).not.toBeChecked();
    expect(within(pregnancy).getByText('Required')).toBeInTheDocument();

    await user.click(within(pregnancy).getByRole('radio', { name: 'Unknown' }));
    const immuno = questionGroup(/Immunodeficiency: does the person have an immunodeficiency\?/);
    await user.click(within(immuno).getByRole('radio', { name: 'No' }));

    const v = form.values();
    expect(v.safety.pregnancy).toBe('unknown');
    expect(v.safety.immunodeficiency).toBe('no');
    expect(v.safety.allergies).toBe('');
    // Additional questions are behind "More questions", not all shown at once.
    expect(screen.queryByRole('group', { name: /Is there a wound today/ })).not.toBeInTheDocument();
  });

  it('asks how severe an immunodeficiency is only after "Yes"', async () => {
    const user = userEvent.setup();
    const form = renderWithForm(<SafetySection />);
    expect(screen.queryByRole('group', { name: /How severe is the immunodeficiency/ })).not.toBeInTheDocument();
    const immuno = questionGroup(/Immunodeficiency: does the person have an immunodeficiency\?/);
    await user.click(within(immuno).getByRole('radio', { name: 'Yes' }));
    const severity = questionGroup(/How severe is the immunodeficiency/);
    await user.click(within(severity).getByRole('radio', { name: 'Unknown' }));
    expect(form.values().immunodeficiencySeverity).toBe('unknown');
  });

  it('shows an uncertain allergy note verbatim and never turns it into an answer', () => {
    const note: BookletNote = {
      id: 'n1',
      text: 'Penicillin?',
      source_page: 2,
      kind: 'allergy',
      extraction_source: 'demo',
    };
    const form = renderWithForm(<SafetySection />, { notes: [note] });
    const allergies = questionGroup(/Does the person have relevant allergies\?/);
    expect(within(allergies).getByText('Penicillin?')).toBeInTheDocument();
    expect(within(allergies).getByText(/Please confirm or clarify with the patient/)).toBeInTheDocument();
    expect(within(allergies).getByText('Synthetic demo data')).toBeInTheDocument();
    for (const radio of within(allergies).getAllByRole('radio')) expect(radio).not.toBeChecked();
    expect(form.values().safety.allergies).toBe('');
  });

  it('renders a question the assessment service asked for first, with the service text as plain text', () => {
    const requested = [{ ...SAFETY_QUESTIONS.wound_tetanus, required: true, text: '<b>Wunde heute?</b>' }];
    renderWithForm(<SafetySection requested={requested} />);
    const group = questionGroup(/Wunde heute\?/);
    expect(group).toHaveTextContent('<b>Wunde heute?</b>');
    expect(within(group).getByRole('radio', { name: 'Clean, minor wound' })).toBeInTheDocument();
    expect(screen.getByText('Asked by the assessment service')).toBeInTheDocument();
  });

  it('opens "More questions" on demand', async () => {
    const user = userEvent.setup();
    renderWithForm(<SafetySection />);
    await user.click(screen.getByRole('button', { name: /More questions \(0 answered\)/ }));
    expect(questionGroup(/Is there already a medical order for this vaccination\?/)).toBeInTheDocument();
    expect(screen.getAllByText(/does not evaluate this answer yet/).length).toBeGreaterThan(0);
  });
});
