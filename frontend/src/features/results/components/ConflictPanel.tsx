import { useId, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, CircleMinus } from 'lucide-react';
import { Alert, StatusBadge } from '../../../components/ui';
import type { ConflictView } from '../types';
import { EvidenceItem } from './EvidenceItem';

/**
 * Display labels for the precedence identifiers the engine sends (`precedence_rule`). A label only explains the
 * identifier; which passage applies is the engine's `winner`. Unknown identifiers are shown exactly as given.
 */
const PRECEDENCE_LABEL_KEYS = new Map<string, string>([
  ['lex_superior', 'conflict.rule.lex_superior'],
  ['lex_specialis', 'conflict.rule.lex_specialis'],
]);

export interface ConflictPanelProps {
  conflicts: ConflictView[];
  /** Heading level of the panel title; the passage titles sit one level below. */
  headingLevel?: 3 | 4;
}

/**
 * Conflicting sources as the assessment service reported them. Both passages are always shown, side by side on wide
 * screens, with their versions and dates; which one applies and why comes from the service (`winner`,
 * `precedence_rule`). This component holds no precedence logic and never hides the passage that was not applied.
 */
export function ConflictPanel({ conflicts, headingLevel = 3 }: ConflictPanelProps): JSX.Element | null {
  const { t } = useTranslation();
  const headingId = useId();
  if (conflicts.length === 0) return null;
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  const itemLevel = headingLevel === 3 ? 4 : 5;

  return (
    <section aria-labelledby={headingId} className="@container flex flex-col gap-3">
      <Alert tone="warning" live="off">
        <Heading id={headingId} className="font-semibold leading-snug">
          {t('conflict.title')}
        </Heading>
        <p className="mt-1">{t('conflict.intro')}</p>
      </Alert>

      <ol className="flex flex-col gap-4">
        {conflicts.map((c, i) => (
          <li key={`${c.winner.key}-${c.loser.key}-${i}`} className="flex flex-col gap-3">
            {/* Side by side only when the panel itself is wide (the results column is narrow on desktop). */}
            <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
              <div className="flex flex-col gap-2" data-testid="conflict-winner">
                <div>
                  <StatusBadge tone="info" icon={<CircleCheck aria-hidden="true" className="size-4 shrink-0" />}>
                    {t('conflict.applied')}
                  </StatusBadge>
                </div>
                <EvidenceItem evidence={c.winner} headingLevel={itemLevel} />
              </div>
              <div className="flex flex-col gap-2" data-testid="conflict-loser">
                <div>
                  <StatusBadge tone="neutral" icon={<CircleMinus aria-hidden="true" className="size-4 shrink-0" />}>
                    {t('conflict.notApplied')}
                  </StatusBadge>
                </div>
                <EvidenceItem evidence={c.loser} headingLevel={itemLevel} />
              </div>
            </div>
            <div className="rounded-sm border border-line bg-page p-3">
              <p className="text-[15px] font-semibold leading-snug text-ink">{t('conflict.precedence')}</p>
              <PrecedenceText rule={c.precedence_rule} />
              <p className="mt-2 text-[15px] leading-snug text-ink-muted">{t('conflict.limitation')}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function PrecedenceText({ rule }: { rule: string }): JSX.Element {
  const { t } = useTranslation();
  const id = rule.trim();
  if (id === '') return <p className="mt-1 leading-snug text-ink-muted">{t('conflict.noPrecedence')}</p>;
  const labelKey = PRECEDENCE_LABEL_KEYS.get(id);
  return (
    <>
      <p className="mt-1 whitespace-pre-line leading-snug text-ink">{labelKey ? t(labelKey) : rule}</p>
      {labelKey && (
        <p className="mt-0.5 font-mono text-[14px] leading-snug text-ink-muted">{t('conflict.ruleId', { id })}</p>
      )}
    </>
  );
}
