/**
 * The places in the app, in navigation order. counter = the Impfberatung, the landing view; voice = the phone agent's
 * desk (#95), next to it; assessment = the five-section form ("Ausführliche Anamnese"). Navigation is in-memory
 * state, never the URL, so nothing leaks into history.
 */
export const VIEWS = ['counter', 'voice', 'assessment', 'sources', 'about'] as const;
export type View = (typeof VIEWS)[number];

/** Each view renders its h1 with this id and tabIndex={-1}; the app moves focus there after navigation. */
export function viewHeadingId(view: View): string {
  return `${view}-title`;
}
