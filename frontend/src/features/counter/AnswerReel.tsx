import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Glyph } from './Glyph';
import { toneOf } from './model';
import { COUNTER_NS } from './strings';

/** The questions the case screen answers, each with the answer values the engine can give for it (no results). */
const ROWS: { q: string; values: string[] }[] = [
  {
    q: 'rowRec',
    values: ['recommended', 'optional_on_request', 'due_later', 'not_recommended', 'needs_info'],
  },
  {
    q: 'rowPh',
    values: ['allowed', 'doctor_needed', 'followup_doses_only', 'needs_info'],
  },
  {
    q: 'rowToday',
    values: ['covered_pharmacy', 'covered_with_medical_order', 'not_covered', 'needs_info'],
  },
  {
    q: 'row27',
    values: ['covered_pharmacy', 'not_covered', 'covered_with_medical_order', 'needs_info'],
  },
  { q: 'rowTogether', values: ['same_visit_ok'] },
];
const STEP_MS = 1900;

/**
 * The compose screen's poster: what the case screen will answer, cycling through the possible answers of each question
 * in their state colours. Decorative (aria-hidden): the same questions are read out on the case screen. Still under
 * reduced motion.
 */
export function AnswerReel() {
  const { t } = useTranslation(COUNTER_NS);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => setTick((n) => n + 1), STEP_MS);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="cx-reel" aria-hidden="true">
      <p className="cx-reel-k">{t('reelKicker')}</p>
      <ul>
        {ROWS.map((r, i) => {
          const v = r.values[(tick + i) % r.values.length]!;
          const tone = toneOf(v);
          return (
            <li key={r.q}>
              <span className="cx-reel-q">{t(r.q)}</span>
              <span className="cx-reel-a" data-tone={tone} key={r.values.length > 1 ? v + tick : v}>
                <Glyph tone={tone} />
                {t(`value.${v}`)}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="cx-reel-foot">{t('reelFoot')}</p>
    </div>
  );
}
