import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FlaskConical } from 'lucide-react';
import { Button, DemoBadge } from '../../components/ui';
import { parsePartialDate } from '../../lib/datePrecision';
import { newId } from '../../lib/ids';
import { readingOf, type BookletNote, type RecordDraft } from '../assessment/model';
import type { AssessmentFormValues } from '../assessment/schema';
import { useBookletImages } from '../booklet/imageStore';
import { useRecords } from '../records/useRecords';
import { useEvidenceLens } from './EvidenceStore';
import {
  SYNTHETIC_ALLERGY_NOTE,
  SYNTHETIC_FRAME,
  SYNTHETIC_PAGE,
  SYNTHETIC_SCENARIOS,
  buildSyntheticBookletSvg,
  type SyntheticScenario,
  rasterizeSvgToPng,
  syntheticTokens,
} from './fixtures/syntheticBooklet';
import { evidenceFromOcr } from './lib/adapters';
import { noteKey } from './presentation';

type Scenario = SyntheticScenario;

const DEMO_FILE_NAME = 'synthetic-demo-page.png';

/** A labelled demo record for one synthetic scenario on the generated page. */
export function demoRecord(s: Scenario, imageId: string, page: number): RecordDraft {
  const parsed = s.iso_date ? null : parsePartialDate(s.date_text ?? '');
  const date =
    s.iso_date !== null
      ? { precision: 'exact' as const, value: s.iso_date }
      : parsed && parsed.valid
        ? { precision: parsed.precision, value: parsed.value }
        : { precision: 'unknown' as const, value: null };
  const base: RecordDraft = {
    temporary_record_id: newId('rec'),
    vaccine_id: s.vaccine_id,
    original_vaccine_name: s.original_vaccine_name,
    antigen_components: [...s.antigen_components],
    administration_date: date.value,
    date_precision: date.precision,
    original_date_text: s.date_text ?? null,
    dose_annotation: s.dose_annotation ?? null,
    source_page: page,
    verification_status: 'needs_review',
    meta: {
      origin: 'extracted',
      extraction_source: 'demo',
      human_confirmed: false,
      image_id: imageId,
      expiry_date_text: null,
      note: null,
      lot: s.lot,
      confidence: null,
      extracted_text: [s.original_vaccine_name, s.date_text].filter(Boolean).join(' · ') || null,
      region: s.crop ? { ...s.crop } : null,
      section_heading: s.section_heading,
      unclear: s.situation === 'multiple',
      unclear_reason: null,
      alternatives: [],
      possible_duplicate_of: null,
    },
  };
  return { ...base, meta: { ...base.meta, reading: readingOf(base) } };
}

/**
 * Loads one generated, clearly labelled booklet page with six demo entries (field-level, record-level, page only,
 * empty location, two possible places, to be marked by hand) and one allergy note, so every evidence situation can
 * be shown without real data. The page is drawn in the browser; nothing is fetched or sent. Real reader output is
 * never replaced: the demo entries are added next to whatever is there and carry the demo badge.
 */
export function DemoLoader() {
  const { t } = useTranslation();
  const images = useBookletImages();
  const records = useRecords();
  const lens = useEvidenceLens();
  const { getValues, setValue } = useFormContext<AssessmentFormValues>();
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  // Loaded once per assessment: the lens remembers it, so the button stays off after the section re-renders.
  const page = images.images.find((i) => i.name === DEMO_FILE_NAME)?.page ?? null;
  const loaded = lens.hasDemo;

  async function load() {
    setState('loading');
    try {
      const blob = await rasterizeSvgToPng(buildSyntheticBookletSvg(), SYNTHETIC_PAGE.width, SYNTHETIC_PAGE.height);
      const before = images.images.length;
      const result = await images.add([blob], 'local', [DEMO_FILE_NAME]);
      const imageId = result.added[0];
      if (!imageId) {
        setState('failed');
        return;
      }
      const pageIndex = before + 1;
      const tokens = syntheticTokens(imageId, pageIndex);
      const frame = SYNTHETIC_FRAME(imageId);
      for (const s of SYNTHETIC_SCENARIOS) {
        const record = demoRecord(s, imageId, pageIndex);
        records.add(record);
        // `ocr` scenarios get evidence from exact token matches; `reader` ones use their crop like real reader output.
        if (s.source === 'ocr') {
          lens.registerDemoEvidence(
            record.temporary_record_id,
            evidenceFromOcr({ recordId: record.temporary_record_id, imageId, pageIndex, fields: s.fields, tokens, frame, demo: true }),
          );
        }
      }
      const note: BookletNote = {
        id: newId('note'),
        text: SYNTHETIC_ALLERGY_NOTE.text,
        source_page: pageIndex,
        kind: 'allergy',
        extraction_source: 'demo',
      };
      setValue('notes', [...(getValues('notes') ?? []), note], { shouldDirty: true });
      lens.registerDemoEvidence(
        noteKey(note),
        evidenceFromOcr({ recordId: noteKey(note), imageId, pageIndex, fields: { [SYNTHETIC_ALLERGY_NOTE.field]: note.text }, tokens, frame, demo: true }),
      );
      lens.setCurrentImageId(imageId);
      setState('idle');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="rounded-sm border border-dashed border-line-strong bg-page p-3">
      <div className="flex flex-wrap items-center gap-2">
        <DemoBadge label={t('evidenceLens.demo.badge')} />
        <h3 className="font-semibold text-ink">{t('evidenceLens.demo.title')}</h3>
      </div>
      <p className="mt-1 text-[15px] leading-snug text-ink">{t('evidenceLens.demo.body')}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button
          icon={<FlaskConical aria-hidden="true" className="size-5" />}
          onClick={() => void load()}
          loading={state === 'loading'}
          disabled={loaded}
        >
          {t('evidenceLens.demo.load')}
        </Button>
        <p role="status" className="text-[15px] text-ink">
          {loaded && page !== null && t('evidenceLens.demo.loaded', { page })}
          {state === 'failed' && t('evidenceLens.demo.failed')}
        </p>
      </div>
    </div>
  );
}
