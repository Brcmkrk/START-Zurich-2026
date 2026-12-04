import recorded from './booklet.success.json';
import type { BookletRead } from '../../../lib/api/booklet';

/**
 * Recorded example for the booklet reader, shown only behind a DemoBadge when /api/booklet/read is not reachable.
 * Origin: contracts/examples/booklet.success.json on origin/task/contract (f55f17e), copied unchanged.
 * Its own note: "Synthetic example. Data pack content never goes into this repo." It is fictional and contains
 * no medical decision: only what a reader would extract from a booklet page.
 */
export const RECORDED_BOOKLET: BookletRead = {
  booklet_id: recorded.booklet_id,
  entries: recorded.entries.map((e) => ({ ...e, alternatives: [...e.alternatives] })),
};
