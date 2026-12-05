import type { BoundingBox, OcrToken } from '../model';
import { boxesIntersect, unionBoxes } from './geometry';

/**
 * Deterministic matching of extracted text to OCR tokens. Exact equality after a fixed normalization only: no fuzzy
 * matching, no diacritic folding, and several equal matches are reported as ambiguous, never resolved by order.
 */

export type TokenMatch = { tokens: OcrToken[]; pixelBox: BoundingBox };

export type MatchResult =
  | { kind: 'unique'; match: TokenMatch }
  | { kind: 'ambiguous'; candidates: TokenMatch[] }
  | { kind: 'none' };

export interface MatchOptions {
  /** Only tokens of this image are considered. */
  imageId?: string;
  /** Pixel box (same frame as the tokens) of the entry the text belongs to; only used to choose among several runs. */
  anchorPixelBox?: BoundingBox;
}

/** Largest horizontal gap inside a run, as a multiple of the median token height of the line. */
export const MAX_GAP_FACTOR = 1.5;
/** Two tokens without a line id share a line when they overlap vertically by this share of the smaller height. */
export const LINE_OVERLAP_SHARE = 0.5;

/**
 * NFKC, lower case, trimmed, whitespace collapsed, `.` `/` `-` between two digits unified to `.`, one trailing `.`
 * or `,` dropped. Accented letters are kept as they are ("Rötheln" never equals "Rotheln").
 */
export function normalizeForMatch(text: string): string {
  let s = text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  s = s.replace(/(?<=\d)[./-](?=\d)/g, '.');
  s = s.replace(/[.,]$/, '').trim();
  return s;
}

function usableBox(b: BoundingBox): boolean {
  return (
    Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.width) && Number.isFinite(b.height) && b.width > 0 && b.height > 0
  );
}

function verticalOverlap(a: BoundingBox, b: BoundingBox): number {
  return Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
}

function compareTokens(a: OcrToken, b: OcrToken): number {
  return a.pixelBox.x - b.pixelBox.x || a.pixelBox.y - b.pixelBox.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Groups tokens into lines: by `lineId` when present, otherwise by vertical overlap (connected components of the
 * pairwise overlap relation, so the result does not depend on the input order). Tokens of different images never
 * share a line. Each line is sorted left to right; lines are ordered top to bottom.
 */
export function groupLines(tokens: readonly OcrToken[]): OcrToken[][] {
  const byImage = new Map<string, OcrToken[]>();
  for (const t of tokens) {
    const list = byImage.get(t.imageId);
    if (list) list.push(t);
    else byImage.set(t.imageId, [t]);
  }
  return [...byImage.values()].flatMap(groupLinesOfImage);
}

function groupLinesOfImage(tokens: readonly OcrToken[]): OcrToken[][] {
  const byId = new Map<string, OcrToken[]>();
  const loose: OcrToken[] = [];
  for (const t of tokens) {
    if (t.lineId !== undefined) {
      const line = byId.get(t.lineId);
      if (line) line.push(t);
      else byId.set(t.lineId, [t]);
    } else {
      loose.push(t);
    }
  }
  const parent = loose.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r]!;
    let k = i;
    while (parent[k] !== r) {
      const next = parent[k]!;
      parent[k] = r;
      k = next;
    }
    return r;
  };
  for (let i = 0; i < loose.length; i += 1) {
    for (let j = i + 1; j < loose.length; j += 1) {
      const a = loose[i]!.pixelBox;
      const b = loose[j]!.pixelBox;
      if (verticalOverlap(a, b) >= LINE_OVERLAP_SHARE * Math.min(a.height, b.height)) {
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
      }
    }
  }
  const components = new Map<number, OcrToken[]>();
  loose.forEach((t, i) => {
    const r = find(i);
    const line = components.get(r);
    if (line) line.push(t);
    else components.set(r, [t]);
  });
  const lines = [...byId.values(), ...components.values()].map((line) => [...line].sort(compareTokens));
  return lines.sort(compareLines);
}

function compareLines(a: OcrToken[], b: OcrToken[]): number {
  const ta = a[0]!;
  const tb = b[0]!;
  return ta.pixelBox.y - tb.pixelBox.y || compareTokens(ta, tb);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function wordCount(normalized: string): number {
  return normalized === '' ? 0 : normalized.split(' ').length;
}

/** Every run of consecutive tokens in one line whose joined text equals the normalized query. */
function runsInLine(line: OcrToken[], query: string, queryWords: number): TokenMatch[] {
  const maxGap = MAX_GAP_FACTOR * median(line.map((t) => t.pixelBox.height));
  // A run of n tokens has at least n - 1 words after normalization (only the last token can vanish entirely).
  const maxRun = queryWords + 1;
  const runs: TokenMatch[] = [];
  for (let i = 0; i < line.length; i += 1) {
    let joined = '';
    for (let j = i; j < line.length && j - i < maxRun; j += 1) {
      const tok = line[j]!;
      if (j > i) {
        const prev = line[j - 1]!;
        const gap = tok.pixelBox.x - (prev.pixelBox.x + prev.pixelBox.width);
        if (gap > maxGap) break;
      }
      joined = j === i ? tok.text : `${joined} ${tok.text}`;
      if (normalizeForMatch(joined) === query) {
        const tokens = line.slice(i, j + 1);
        runs.push({ tokens, pixelBox: unionBoxes(tokens.map((t) => t.pixelBox)) });
      }
    }
  }
  return runs;
}

/**
 * Finds `text` among OCR tokens. Zero runs: none. One run: unique. Several runs: unique only when an anchor box is
 * given and exactly one run intersects it; otherwise ambiguous with every run as a candidate.
 */
export function matchText(text: string, tokens: readonly OcrToken[], opts: MatchOptions = {}): MatchResult {
  const query = normalizeForMatch(text);
  if (query === '') return { kind: 'none' };
  const usable = tokens.filter(
    (t) =>
      (opts.imageId === undefined || t.imageId === opts.imageId) &&
      usableBox(t.pixelBox) &&
      normalizeForMatch(t.text) !== '',
  );
  const queryWords = wordCount(query);
  const runs = groupLines(usable).flatMap((line) => runsInLine(line, query, queryWords));
  if (runs.length === 0) return { kind: 'none' };
  if (runs.length === 1) return { kind: 'unique', match: runs[0]! };
  const anchor = opts.anchorPixelBox;
  if (anchor && usableBox(anchor)) {
    const hits = runs.filter((r) => boxesIntersect(r.pixelBox, anchor));
    if (hits.length === 1) return { kind: 'unique', match: hits[0]! };
  }
  return { kind: 'ambiguous', candidates: runs };
}
