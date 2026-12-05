export interface LinkItem {
  vaccine: string;
  recommended: string;
  pharmacy: string;
  coverage: string;
  next: string | null;
}
type Lang3 = 'de' | 'fr' | 'en';
interface Labels {
  title: string;
  big: { pha: Record<string, string>; pay: Record<string, string> };
  stub: string;
  lead: string;
  vaccine: Record<string, string>;
  rec: Record<string, string>;
  pha: Record<string, string>;
  pay: Record<string, string>;
  where: string;
  pays: string;
  next: string;
  none: string;
  from2027: string;
  sourceWord: string;
  scan: string;
  ics: string;
  reminder: string;
  source: string;
  empty: string;
}
export const VAC: Record<string, string>;
export const REC: Record<string, string>;
export const PHA: Record<string, string>;
export const PAY: Record<string, string>;
/** Colour family of a verdict value: yes, cond, no, later or open. */
export function tone(value: string): 'yes' | 'cond' | 'no' | 'later' | 'open';
export const LABELS: Record<Lang3, Labels>;
export function encode(items: LinkItem[]): string;
export function decode(fragment: string): LinkItem[];
export function ics(item: LinkItem & { next: string }, lang: Lang3): string;
