/**
 * Temporary ids for records, images and notes that live only in memory for one assessment.
 * They carry no meaning and are never derived from patient data.
 */

let counter = 0;

export function newId(prefix: string): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return `${prefix}_${c.randomUUID()}`;
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`;
}
