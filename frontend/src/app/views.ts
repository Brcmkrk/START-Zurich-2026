/** The places in the app. The assessment is the landing view; counter = the counter screen (#55), a navigation item;
 * voice = the phone agent's desk (#95). Navigation is in-memory state, never the URL, so nothing leaks into history. */
export const VIEWS = ['assessment', 'sources', 'about', 'counter', 'voice'] as const;
export type View = (typeof VIEWS)[number];

/** Each view renders its h1 with this id and tabIndex={-1}; the app moves focus there after navigation. */
export function viewHeadingId(view: View): string {
  return `${view}-title`;
}
