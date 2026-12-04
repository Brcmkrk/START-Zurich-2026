import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../i18n';
import type { RecordDraft } from '../features/assessment/model';
import { emptyAssessment, type AssessmentFormValues } from '../features/assessment/schema';
import { BookletImagesProvider } from '../features/booklet/imageStore';
import { HistoryEntrySection } from '../features/history/HistoryEntrySection';

beforeEach(async () => {
  await i18n.changeLanguage('en-CH');
});

afterEach(async () => {
  await i18n.changeLanguage('de-CH');
});

const manualRecord: RecordDraft = {
  temporary_record_id: 'manual-1',
  vaccine_id: 'influenza',
  original_vaccine_name: null,
  antigen_components: ['influenza'],
  administration_date: '2025',
  date_precision: 'year',
  original_date_text: '2025',
  dose_annotation: null,
  source_page: null,
  verification_status: 'verified',
  meta: {
    origin: 'manual',
    extraction_source: null,
    human_confirmed: true,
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
  },
};

let form: UseFormReturn<AssessmentFormValues>;

function Harness({ children }: { children: ReactNode }) {
  form = useForm<AssessmentFormValues>({ defaultValues: { ...emptyAssessment(), records: [manualRecord] } });
  return <FormProvider {...form}>{children}</FormProvider>;
}

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BookletImagesProvider>
        <Harness>
          <HistoryEntrySection />
        </Harness>
      </BookletImagesProvider>
    </QueryClientProvider>,
  );
}

async function loadDemo(scenario: string) {
  fireEvent.change(screen.getByLabelText('Demonstration scenario'), { target: { value: scenario } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Use demonstration data (synthetic)' }));
  });
}

describe('HistoryEntrySection', () => {
  it('offers upload, manual entry and "record unavailable", and records the completeness separately', () => {
    renderSection();
    expect(screen.getByRole('radio', { name: 'Upload vaccination booklet' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Enter vaccination records manually' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Vaccination record unavailable' }));
    expect(form.getValues('historyMode')).toBe('unavailable');
    expect(screen.getByText(/The assessment continues without documented doses/)).toBeInTheDocument();
    expect(form.getValues('historyStatus')).toBe('');
    fireEvent.click(screen.getByRole('radio', { name: 'Unknown completeness' }));
    expect(form.getValues('historyStatus')).toBe('unknown');
  });

  it('adds extracted records next to the manual ones, and a new reading replaces only the extracted ones', async () => {
    renderSection();
    fireEvent.click(screen.getByRole('radio', { name: 'Upload vaccination booklet' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show demonstration data (synthetic)' }));

    await loadDemo('A');
    await waitFor(() => expect(form.getValues('records').length).toBeGreaterThan(1));
    const afterA = form.getValues('records');
    expect(afterA.filter((r) => r.meta.origin === 'manual')).toEqual([manualRecord]);
    expect(afterA.filter((r) => r.meta.origin === 'extracted').every((r) => r.verification_status !== 'verified')).toBe(true);
    // Birth date from the booklet: prefilled, but explicitly not confirmed.
    expect(form.getValues('birthDate')).toBe('1971-02-02');
    expect(form.getValues('birthDateSource')).toBe('booklet');
    expect(form.getValues('birthDateConfirmed')).toBe(false);
    expect(screen.getByText(/prefilled in section 3 as not confirmed/)).toBeInTheDocument();

    const extractedA = afterA.length - 1;
    // The demonstration disclosure stays open after loading.
    expect(screen.getByRole('button', { name: 'Hide demonstration data' })).toHaveAttribute('aria-expanded', 'true');
    await loadDemo('D');
    await waitFor(() => expect(screen.getByText(/The new reading replaced/)).toBeInTheDocument());
    const afterD = form.getValues('records');
    expect(afterD.filter((r) => r.meta.origin === 'manual')).toEqual([manualRecord]);
    expect(afterD.filter((r) => r.meta.origin === 'extracted').map((r) => r.original_date_text)).toEqual([
      '02.04.2020',
      '04.05.2020',
    ]);
    expect(screen.getByText(`The new reading replaced ${extractedA} previously extracted records. Manually entered records were kept.`)).toBeInTheDocument();
  });

  it('never overwrites a birth date the pharmacist already entered', async () => {
    renderSection();
    act(() => form.setValue('birthDate', '1980-06-15'));
    fireEvent.click(screen.getByRole('radio', { name: 'Upload vaccination booklet' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show demonstration data (synthetic)' }));
    await loadDemo('A');
    await waitFor(() => expect(form.getValues('records').length).toBeGreaterThan(1));
    expect(form.getValues('birthDate')).toBe('1980-06-15');
    expect(form.getValues('birthDateSource')).toBe('manual');
  });
});
