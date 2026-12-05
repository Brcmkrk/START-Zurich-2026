export interface LinkItem {
  vaccine: string;
  recommended: string;
  pharmacy: string;
  coverage: string;
  next: string | null;
  /** The next date holds only if the vaccine is given today (I2 next_if_given_today). */
  ifToday?: boolean;
  /** The first dose is the doctor's (status doctor_needed) while the pharmacy gives follow-up doses. */
  doctor?: boolean;
}
type Lang3 = 'de' | 'fr' | 'en';
interface Labels {
  title: string;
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
  /** Between the word "Source" and the document: ": " or the French " : ". */
  sep: string;
  pageWord: string;
  /** The document by its id, in this language (empty for German: the engine's own title is used). */
  docs: Record<string, string>;
  scan: string;
  ics: string;
  calQr: string;
  reminder: string;
  source: string;
  empty: string;
  ifToday: string;
  doctor: string;
  open: string;
  about: Record<string, string>;
  calendar: string;
  appt: string;
  apptSummary: string;
  apptIcs: string;
  at: string;
}
/** The vaccination appointment: local date and time, and the vaccines given then. */
export interface Appointment {
  date: string;
  time: string;
  vaccines: string[];
}
/** Colour family of a verdict value: yes, cond, no, later or open. */
export function tone(value: string): 'yes' | 'cond' | 'no' | 'later' | 'open';
export const LABELS: Record<Lang3, Labels>;
export function encode(items: LinkItem[]): string;
export function decode(fragment: string): LinkItem[];
export function ics(item: LinkItem & { next: string }, lang: Lang3): string;
export function veventQr(item: LinkItem & { next: string }, lang: Lang3): string;
export function longDate(iso: string, lang: Lang3): string;
export function aboutKey(recommended: string, status: string): string | null;
export function sourceLine(
  cite: {
    doc_id: string;
    title: string;
    version?: string | null;
    page?: number | null;
    /** The page of the same passage in the French plan, sent with doc_local in a French answer. */
    page_local?: number | null;
    doc_local?: object | null;
  } | null,
  lang: Lang3,
): string;
export function nextLine(item: LinkItem, lang: Lang3): { date: string; note: string | null };
export function sheetNext(
  v: { next_due?: string | null; next_if_given_today?: string | null },
  today?: string | null,
): { next: string | null; ifToday?: true };
export function encodeAppointment(a: Appointment | null): string;
export function decodeAppointment(fragment: string): Appointment | null;
export function appointmentIcs(a: Appointment, lang: Lang3): string;
export function appointmentQr(a: Appointment, lang: Lang3): string;
export function appointmentLine(a: Appointment, lang: Lang3): string;
export function appointmentSummary(a: Appointment, lang: Lang3): string;
