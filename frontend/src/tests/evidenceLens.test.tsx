import { useEffect, useState, type ReactNode } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FormProvider, useForm, useFormContext, type UseFormReturn } from 'react-hook-form';
import i18n from '../i18n';
import { readingOf, SAFETY_QUESTION_IDS, type RecordDraft, type SafetyQuestionId } from '../features/assessment/model';
import type { AssessmentFormValues } from '../features/assessment/schema';
import { BookletImagesProvider, useBookletImages } from '../features/booklet/imageStore';
import { EvidenceLensProvider } from '../features/evidence-lens/EvidenceStore';
import { RecordsTable } from '../features/records/RecordsTable';

/**
 * Evidence lens inside the review table (#80): what the reader supplied is shown honestly (an estimated row box,
 * or "location unavailable"), corrections sit next to the original reading and make the form change, while marks
 * and per-field confirmations stay out of the form. Everything lives in memory and goes with the provider.
 */

const en = (key: string, vars?: Record<string, unknown>) => String(i18n.getFixedT('en-CH')(key, vars as never));

let urlCounter = 0;
const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
beforeAll(async () => {
  URL.createObjectURL = (() => `blob:test-${++urlCounter}`) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
});
afterAll(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
});
beforeEach(async () => {
  await i18n.changeLanguage('en-CH');
});

/** A minimal JPEG; with an orientation, an APP1 Exif block whose IFD0 holds tag 0x0112 (big-endian TIFF). */
function jpeg(name: string, orientation: number | null, salt = name): File {
  const head = [0xff, 0xd8];
  const exif =
    orientation === null
      ? []
      : [
          0xff, 0xe1, 0x00, 0x22, // APP1, length 34
          0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
          0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // "MM", 42, IFD0 at 8
          0x00, 0x01, // one entry
          0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, orientation >> 8, orientation & 0xff, 0x00, 0x00,
          0x00, 0x00, 0x00, 0x00, // no next IFD
        ];
  const comment = [...new TextEncoder().encode(salt)];
  const com = [0xff, 0xfe, 0x00, comment.length + 2, ...comment];
  return new File([new Uint8Array([...head, ...exif, ...com, 0xff, 0xd9])], name, { type: 'image/jpeg' });
}

function defaults(): AssessmentFormValues {
  return {
    historyMode: 'upload',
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
  };
}

let n = 0;
function extracted(imageId: string, overrides: Partial<RecordDraft> = {}, meta: Partial<RecordDraft['meta']> = {}): RecordDraft {
  n += 1;
  const r: RecordDraft = {
    temporary_record_id: `rec_lens_${n}`,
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
      extraction_source: 'backend',
      human_confirmed: false,
      image_id: imageId,
      expiry_date_text: null,
      note: null,
      lot: null,
      confidence: 0.95,
      extracted_text: 'Boostrix · 20.05.2008',
      region: { x: 0.1, y: 0.2, w: 0.5, h: 0.1 },
      section_heading: null,
      unclear: false,
      unclear_reason: null,
      alternatives: [],
      possible_duplicate_of: null,
      ...meta,
    },
  };
  return { ...r, meta: { ...r.meta, reading: meta.reading === undefined ? readingOf(r) : meta.reading } };
}

/** Adds the files to the image store, then writes the records made from the new image ids into the form. */
function Seed({ files, make }: { files: File[]; make: (ids: string[]) => RecordDraft[] }) {
  const images = useBookletImages();
  const { setValue } = useFormContext<AssessmentFormValues>();
  useEffect(() => {
    void images.add(files, 'local').then((res) => setValue('records', make(res.added)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);
  return null;
}

interface Rendered {
  form: () => UseFormReturn<AssessmentFormValues>;
  remount: () => void;
  removeFirstImage: () => void;
}

function renderLens(files: File[], make: (ids: string[]) => RecordDraft[]): Rendered {
  const ref: { form: UseFormReturn<AssessmentFormValues> | null; remount: () => void; remove: () => void } = {
    form: null,
    remount: () => undefined,
    remove: () => undefined,
  };
  function Remover() {
    const images = useBookletImages();
    ref.remove = () => images.remove(images.images[0]!.id);
    return null;
  }
  function Harness({ children }: { children: ReactNode }) {
    const form = useForm<AssessmentFormValues>({ defaultValues: defaults() });
    const [session, setSession] = useState(0);
    ref.form = form;
    ref.remount = () => setSession((s) => s + 1);
    return (
      <BookletImagesProvider>
        <FormProvider {...form}>
          <EvidenceLensProvider key={session}>{children}</EvidenceLensProvider>
          <Remover />
        </FormProvider>
      </BookletImagesProvider>
    );
  }
  render(
    <Harness>
      <Seed files={files} make={make} />
      <RecordsTable variant="review" />
    </Harness>,
  );
  return { form: () => ref.form!, remount: () => act(() => ref.remount()), removeFirstImage: () => act(() => ref.remove()) };
}

/** The viewer measures the image on load; jsdom never decodes images, so the test reports a size. */
function loadImages(width = 1000, height = 700) {
  for (const img of document.querySelectorAll<HTMLImageElement>('[data-testid="evidence-stage"] img')) {
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height });
    fireEvent.load(img);
  }
}

const overlays = () => [...document.querySelectorAll<SVGElement>('[data-testid="evidence-overlay"]')];

async function showInBooklet(user: ReturnType<typeof userEvent.setup>, record = 'Boostrix') {
  const button = await screen.findByRole('button', { name: new RegExp(`^Show ${record}.* in the booklet$`) });
  await user.click(button);
  loadImages();
}

describe('evidence lens: what the reader supplied', () => {
  it('shows the reader row box of the selected entry, labelled as estimated and not checked', async () => {
    const user = userEvent.setup();
    renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!)]);
    await showInBooklet(user);
    expect((await screen.findAllByText(en('evidenceLens.precision.record'))).length).toBeGreaterThan(0);
    expect(screen.getAllByText(en('evidenceLens.origin.reader')).length).toBeGreaterThan(0);
    await waitFor(() => expect(overlays()).toHaveLength(1));
    const rect = overlays()[0]!;
    expect(rect.getAttribute('data-region-id')).toMatch(/:reader$/);
    // Image pixels: x 0.1 * 1000, y 0.2 * 700, w 0.5 * 1000, h 0.1 * 700.
    expect(Number(rect.getAttribute('x'))).toBeCloseTo(100);
    expect(Number(rect.getAttribute('y'))).toBeCloseTo(140);
    expect(Number(rect.getAttribute('width'))).toBeCloseTo(500);
    expect(Number(rect.getAttribute('height'))).toBeCloseTo(70);
  });

  it('an all-zero crop gives "page known, location unavailable" and no box', async () => {
    const user = userEvent.setup();
    renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!, {}, { region: { x: 0, y: 0, w: 0, h: 0 } })]);
    await showInBooklet(user);
    expect(await screen.findByText(en('evidenceLens.unusable.none_supplied'))).toBeInTheDocument();
    expect(screen.getAllByText(en('evidenceLens.precision.page')).length).toBeGreaterThan(0);
    expect(overlays()).toHaveLength(0);
  });

  it('a box outside the image is not used', async () => {
    const user = userEvent.setup();
    renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!, {}, { region: { x: 0.8, y: 0.2, w: 0.6, h: 0.1 } })]);
    await showInBooklet(user);
    expect(await screen.findByText(en('evidenceLens.unusable.invalid'))).toBeInTheDocument();
    expect(overlays()).toHaveLength(0);
  });

  it('a photo with an EXIF rotation shows the page without a box and says why', async () => {
    const user = userEvent.setup();
    renderLens([jpeg('rotated.jpg', 6)], ([id]) => [extracted(id!)]);
    await showInBooklet(user);
    expect(await screen.findByText(en('evidenceLens.unusable.orientation_unknown'))).toBeInTheDocument();
    expect(overlays()).toHaveLength(0);
  });

  it('a removed image leaves an honest "image missing" state', async () => {
    const user = userEvent.setup();
    const r = renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!)]);
    await showInBooklet(user);
    await waitFor(() => expect(overlays()).toHaveLength(1));
    r.removeFirstImage();
    expect((await screen.findAllByText(en('evidenceLens.unusable.image_missing'))).length).toBeGreaterThan(0);
    expect(overlays()).toHaveLength(0);
  });
});

describe('evidence lens: pharmacist review', () => {
  it('shows a correction next to the original reading', async () => {
    const user = userEvent.setup();
    renderLens([jpeg('p1.jpg', null)], ([id]) => {
      const r = extracted(id!, { administration_date: null, date_precision: 'unknown', original_date_text: '197?' });
      return [{ ...r, administration_date: '1977', date_precision: 'year', original_date_text: '1977' }];
    });
    await showInBooklet(user);
    const region = await screen.findByRole('region', { name: /^Boostrix/ });
    expect(within(region).getByText(en('evidenceLens.review.corrected'))).toBeInTheDocument();
    expect(within(region).getByText('197?')).toBeInTheDocument();
    expect(within(region).getAllByText(en('evidenceLens.originalText')).length).toBeGreaterThan(0);
    expect(within(region).getAllByText(en('evidenceLens.correction')).length).toBeGreaterThan(0);
  });

  it('confirming a value or marking a region leaves the form untouched; unreadable core values change the entry', async () => {
    const user = userEvent.setup();
    const r = renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!)]);
    await showInBooklet(user);
    const region = await screen.findByRole('region', { name: /^Boostrix/ });
    const before = JSON.stringify(r.form().getValues('records'));

    const items = within(region).getAllByRole('listitem');
    const dateItem = items.find((li) => within(li).queryByText(en('evidenceLens.field.administration_date')))!;
    // The review actions of a value open with "Show in booklet" on that value.
    expect(within(dateItem).queryByRole('button', { name: en('evidenceLens.confirmValue') })).not.toBeInTheDocument();
    await user.click(within(dateItem).getByRole('button', { name: en('evidenceLens.showInBooklet') }));
    await user.click(within(dateItem).getByRole('button', { name: en('evidenceLens.confirmValue') }));
    expect(within(dateItem).getByText(en('evidenceLens.review.confirmed'))).toBeInTheDocument();
    expect(JSON.stringify(r.form().getValues('records'))).toBe(before);
    // A per-field confirmation is not a verification of the entry.
    expect(r.form().getValues('records')[0]!.verification_status).toBe('needs_review');

    await user.click(within(dateItem).getByRole('button', { name: en('evidenceLens.unreadable') }));
    expect(r.form().getValues('records')[0]!.verification_status).toBe('unreadable');
  });

  it('locating manually by keyboard creates a pharmacist mark, which neither verifies nor changes the entry', async () => {
    const user = userEvent.setup();
    const r = renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!, {}, { region: null })]);
    await showInBooklet(user);
    const region = await screen.findByRole('region', { name: /^Boostrix/ });
    const before = JSON.stringify(r.form().getValues('records'));
    await user.click(within(region).getAllByRole('button', { name: en('evidenceLens.locate') })[0]!);
    loadImages();
    const viewport = screen.getByRole('group', { name: new RegExp(`^${en('evidenceViewer.viewerLabel')}`) });
    viewport.focus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    expect((await within(region).findAllByText(en('evidenceLens.precision.manual'))).length).toBeGreaterThan(0);
    await waitFor(() => expect(overlays().some((o) => o.getAttribute('data-region-id')?.startsWith('mark'))).toBe(true));
    expect(JSON.stringify(r.form().getValues('records'))).toBe(before);
  });
});

describe('evidence lens: temporary state', () => {
  it('a language switch keeps the selection and the review state', async () => {
    const user = userEvent.setup();
    renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!)]);
    await showInBooklet(user);
    const region = await screen.findByRole('region', { name: /^Boostrix/ });
    const dateItem = within(region)
      .getAllByRole('listitem')
      .find((li) => within(li).queryByText(en('evidenceLens.field.administration_date')))!;
    await user.click(within(dateItem).getByRole('button', { name: en('evidenceLens.showInBooklet') }));
    await user.click(within(dateItem).getByRole('button', { name: en('evidenceLens.confirmValue') }));
    await act(async () => {
      await i18n.changeLanguage('fr-CH');
    });
    const fr = (key: string) => String(i18n.getFixedT('fr-CH')(key));
    const after = await screen.findByRole('region', { name: /^Boostrix/ });
    expect(within(after).getByText(fr('evidenceLens.review.confirmed'))).toBeInTheDocument();
    expect(within(after).getAllByText(fr('evidenceLens.precision.record')).length).toBeGreaterThan(0);
  });

  it('a new assessment (provider remount) drops the selection, marks and review state', async () => {
    const user = userEvent.setup();
    const r = renderLens([jpeg('p1.jpg', null)], ([id]) => [extracted(id!)]);
    await showInBooklet(user);
    expect(await screen.findByRole('region', { name: /^Boostrix/ })).toBeInTheDocument();
    r.remount();
    await waitFor(() => expect(screen.queryByRole('region', { name: /^Boostrix/ })).not.toBeInTheDocument());
    expect(screen.getByText(en('evidenceLens.viewerEmpty'))).toBeInTheDocument();
  });
});

