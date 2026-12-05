import { useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronsUpDown } from 'lucide-react';
import { Button } from '../../../components/ui';
import type { AssessmentResult, VaccineResult } from '../types';
import { VaccineRow } from './VaccineRow';

const VERDICT_DIMENSIONS = ['status', 'recommendation', 'pharmacy', 'coverage_today', 'coverage_2027', 'medical_order'] as const;

function verdictSignature(vaccine: VaccineResult | undefined): string {
  if (!vaccine) return 'missing';
  return JSON.stringify([
    ...VERDICT_DIMENSIONS.map((dimension) => {
      const value = vaccine[dimension];
      return value ? [value.value, value.rule_id] : null;
    }),
    vaccine.next_due,
  ]);
}

/** Returns the vaccine rows whose engine verdict or next-due answer changed after a live flip. */
export function changedVaccineIds(before: AssessmentResult | null, after: AssessmentResult): ReadonlySet<string> {
  if (!before) return new Set();
  const previous = new Map(before.vaccines.map((v) => [v.vaccine_id, v]));
  return new Set(
    after.vaccines.filter((v) => verdictSignature(previous.get(v.vaccine_id)) !== verdictSignature(v)).map((v) => v.vaccine_id),
  );
}

export interface VaccineAccordionProps {
  /** In catalogue order, every requested vaccine (unanswered ones with evaluated = false). */
  vaccines: VaccineResult[];
  assessmentDate: string;
  changed?: ReadonlySet<string>;
}

/** One expandable row per vaccine, in the order the result lists them. Each row opens on its own. */
export function VaccineAccordion({ vaccines, assessmentDate, changed = new Set() }: VaccineAccordionProps): JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const allOpen = vaccines.length > 0 && vaccines.every((v) => open.has(v.vaccine_id));

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (vaccines.length === 0) return <p className="text-ink-muted">{t('results.noVaccines')}</p>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-ink">{t('results.vaccinesTitle')}</h3>
        <Button
          variant="ghost"
          icon={<ChevronsUpDown aria-hidden="true" className="size-5" />}
          onClick={() => setOpen(allOpen ? new Set() : new Set(vaccines.map((v) => v.vaccine_id)))}
        >
          {allOpen ? t('results.actions.collapseAll') : t('results.actions.expandAll')}
        </Button>
      </div>
      <ul className="space-y-3">
        {vaccines.map((v) => (
          <li key={v.vaccine_id}>
            <VaccineRow
              vaccine={v}
              assessmentDate={assessmentDate}
              expanded={open.has(v.vaccine_id)}
              changed={changed.has(v.vaccine_id)}
              onToggle={() => toggle(v.vaccine_id)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
