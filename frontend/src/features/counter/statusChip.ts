import type { VaccineDecision } from '../../types/api';
import { statusTone, type Tone } from './model';

export interface StatusChip {
  tone: Tone;
  /** The engine's status line (status_text) when it adds a clause or a date; null: the counter's own word. */
  text: string | null;
}

/**
 * The status chip at the head of a vaccine column. Its words are the engine's status line, which adds the date a
 * catch-up or a booster fell due ('Nachholen, fällig seit 15.11.2026') and the clause a doctor case adds. Its colour
 * follows that clause: a due dose that OKP pays only on a doctor's order (pregnancy, unknown status) is amber, never
 * the green of a plain 'go'; a severe acute illness reads as later. A status the first row already says in words
 * (`hidden`) shows no chip unless the engine adds a clause. Without a clause or a date the chip keeps the counter's
 * own word, so a plain status follows the screen language.
 */
export function statusChip(v: VaccineDecision, base: Tone, hidden: ReadonlySet<string>): StatusChip | null {
  const note = v.status_note ?? null;
  if (!note && hidden.has(v.status)) return null;
  const tone: Tone = note?.startsWith('order_') ? 'cond' : note === 'contra_acute' ? 'later' : base;
  // the engine writes the date into a catch-up's or a booster's line only once that date has passed
  const since = (v.status === 'catch_up' || v.status === 'booster_due') && /\d/.test(v.status_text ?? '');
  return { tone, text: (note || since) && v.status_text ? v.status_text : null };
}

/**
 * The tone a vaccine carries wherever its status is shown at a glance (the chip, the vaccine navigation): the chip's
 * tone when the engine adds a clause, else the status's own. A doctor-order case is never green in one place and
 * amber in another.
 */
export function headTone(v: VaccineDecision, hidden: ReadonlySet<string>): Tone {
  const base = statusTone(v.status);
  return statusChip(v, base, hidden)?.tone ?? base;
}
