import { useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronsUpDown } from 'lucide-react';
import { Button } from '../../../components/ui';
import type { VaccineResult } from '../types';
import { VaccineRow } from './VaccineRow';

export interface VaccineAccordionProps {
  /** In catalogue order, every requested vaccine (unanswered ones with evaluated = false). */
  vaccines: VaccineResult[];
  assessmentDate: string;
}

/** One expandable row per vaccine, in the order the result lists them. Each row opens on its own. */
export function VaccineAccordion({ vaccines, assessmentDate }: VaccineAccordionProps): JSX.Element {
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
              onToggle={() => toggle(v.vaccine_id)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
