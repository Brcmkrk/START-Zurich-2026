import { describe, expect, it } from 'vitest';
import { groupLines, matchText, normalizeForMatch } from '../features/evidence-lens/lib/matching';
import type { OcrToken } from '../features/evidence-lens/model';

let n = 0;
function tok(text: string, x: number, y: number, w: number, h = 20, extra: Partial<OcrToken> = {}): OcrToken {
  n += 1;
  return { id: `t${n}`, imageId: 'img1', pageIndex: 1, text, pixelBox: { x, y, width: w, height: h }, ...extra };
}

const ids = (tokens: OcrToken[]) => tokens.map((t) => t.text);

describe('normalizeForMatch', () => {
  it('applies NFKC, lower case, trimming and whitespace collapsing', () => {
    expect(normalizeForMatch('  Boostrix \t  Polio ')).toBe('boostrix polio');
    expect(normalizeForMatch('ＦＳＭＥ')).toBe('fsme'); // full-width letters (NFKC)
    expect(normalizeForMatch('ﬁ')).toBe('fi');
  });

  it('unifies date separators between digits and drops one trailing dot or comma', () => {
    expect(normalizeForMatch('12/03/2018')).toBe('12.03.2018');
    expect(normalizeForMatch('12-03-2018')).toBe('12.03.2018');
    expect(normalizeForMatch('12.03.2018.')).toBe('12.03.2018');
    expect(normalizeForMatch('Tetanus,')).toBe('tetanus');
    expect(normalizeForMatch('FSME-Immun')).toBe('fsme-immun'); // not between digits
    expect(normalizeForMatch('FSME / TBE')).toBe('fsme / tbe');
  });

  it('keeps accented letters (no diacritic folding)', () => {
    expect(normalizeForMatch('Rötheln')).toBe('rötheln');
    expect(normalizeForMatch('Rötheln')).not.toBe(normalizeForMatch('Rotheln'));
    // Composed and decomposed forms are the same text after NFKC.
    expect(normalizeForMatch('Rötheln')).toBe(normalizeForMatch('Rötheln'));
  });
});

describe('groupLines', () => {
  it('groups by line id when present, otherwise by vertical overlap, left to right', () => {
    const a = tok('b', 200, 100, 50);
    const b = tok('a', 100, 105, 50);
    const c = tok('next', 100, 140, 50);
    const d = tok('x', 400, 300, 20, 20, { lineId: 'L1' });
    const e = tok('y', 300, 340, 20, 20, { lineId: 'L1' });
    const lines = groupLines([a, c, d, b, e]);
    expect(lines.map(ids)).toEqual([['a', 'b'], ['next'], ['y', 'x']]);
  });

  it('needs an overlap of at least half the smaller height', () => {
    const a = tok('a', 0, 0, 10, 20);
    const b = tok('b', 20, 11, 10, 20); // overlap 9 < 10
    expect(groupLines([a, b])).toHaveLength(2);
    const c = tok('c', 20, 10, 10, 20); // overlap 10 = 10
    expect(groupLines([a, c])).toHaveLength(1);
  });
});

describe('matchText', () => {
  it('matches a single token equal to the whole query', () => {
    const date = tok('12.03.2018', 300, 100, 120);
    const result = matchText('12.03.2018', [tok('Revaxis', 100, 100, 90), date]);
    expect(result.kind).toBe('unique');
    if (result.kind === 'unique') {
      expect(result.match.tokens).toEqual([date]);
      expect(result.match.pixelBox).toEqual(date.pixelBox);
    }
  });

  it('matches a date written with other separators', () => {
    const result = matchText('12/03/2018', [tok('12.03.2018', 300, 100, 120)]);
    expect(result.kind).toBe('unique');
  });

  it('matches a run of tokens and returns the union of their boxes', () => {
    const tokens = [tok('Boostrix', 100, 100, 80), tok('Polio', 190, 102, 50, 22), tok('05.06.2020', 400, 100, 100)];
    const result = matchText('boostrix  polio', tokens);
    expect(result.kind).toBe('unique');
    if (result.kind === 'unique') {
      expect(ids(result.match.tokens)).toEqual(['Boostrix', 'Polio']);
      expect(result.match.pixelBox).toEqual({ x: 100, y: 100, width: 140, height: 24 });
    }
  });

  it('matches across a trailing comma inside a run', () => {
    const tokens = [tok('Diphtherie,', 0, 0, 110), tok('Tetanus,', 120, 0, 80), tok('Pertussis', 210, 0, 90)];
    expect(matchText('Diphtherie, Tetanus, Pertussis', tokens).kind).toBe('unique');
    expect(matchText('Tetanus', tokens).kind).toBe('unique');
  });

  it('reports a date written twice as ambiguous with both candidates (never the first)', () => {
    const first = tok('12.03.2018', 300, 100, 120);
    const second = tok('12.03.2018', 300, 400, 120);
    const result = matchText('12.03.2018', [second, first]);
    expect(result.kind).toBe('ambiguous');
    if (result.kind === 'ambiguous') {
      expect(result.candidates).toHaveLength(2);
      expect(result.candidates.map((c) => c.tokens[0])).toEqual([first, second]);
    }
  });

  it('uses the anchor only when exactly one candidate intersects it', () => {
    const first = tok('12.03.2018', 300, 100, 120);
    const second = tok('12.03.2018', 300, 400, 120);
    const rowOfSecond = { x: 50, y: 390, width: 900, height: 40 };
    const unique = matchText('12.03.2018', [first, second], { anchorPixelBox: rowOfSecond });
    expect(unique).toEqual({ kind: 'unique', match: { tokens: [second], pixelBox: second.pixelBox } });

    const both = { x: 0, y: 0, width: 1000, height: 1000 };
    expect(matchText('12.03.2018', [first, second], { anchorPixelBox: both }).kind).toBe('ambiguous');
    const neither = { x: 0, y: 700, width: 1000, height: 50 };
    expect(matchText('12.03.2018', [first, second], { anchorPixelBox: neither }).kind).toBe('ambiguous');
    // Touching is not intersecting.
    const touching = { x: 0, y: 420, width: 1000, height: 50 };
    expect(matchText('12.03.2018', [first, second], { anchorPixelBox: touching }).kind).toBe('ambiguous');
  });

  it('does not join words across a gap larger than 1.5 x the median token height', () => {
    // Height 20: allowed gap is 30 px.
    const near = [tok('Encepur', 100, 100, 70), tok('N', 200, 100, 10)]; // gap 30
    expect(matchText('Encepur N', near).kind).toBe('unique');
    const far = [tok('Encepur', 100, 100, 70), tok('N', 201, 100, 10)]; // gap 31
    expect(matchText('Encepur N', far).kind).toBe('none');
  });

  it('does not join words of different lines', () => {
    const tokens = [tok('Encepur', 100, 100, 70, 20, { lineId: 'a' }), tok('N', 180, 100, 10, 20, { lineId: 'b' })];
    expect(matchText('Encepur N', tokens).kind).toBe('none');
  });

  it('never matches approximately', () => {
    const tokens = [tok('Boostrix', 100, 100, 80), tok('Rötheln', 100, 200, 80), tok('12.03.2018', 300, 100, 120)];
    expect(matchText('Bostrix', tokens).kind).toBe('none');
    expect(matchText('Boost', tokens).kind).toBe('none');
    expect(matchText('Rotheln', tokens).kind).toBe('none');
    expect(matchText('Rötheln', tokens).kind).toBe('unique');
    expect(matchText('12.03.2019', tokens).kind).toBe('none');
    expect(matchText('12.3.2018', tokens).kind).toBe('none');
  });

  it('gives none for an empty or whitespace query', () => {
    const tokens = [tok('Boostrix', 100, 100, 80)];
    expect(matchText('', tokens).kind).toBe('none');
    expect(matchText('   ', tokens).kind).toBe('none');
  });

  it('ignores tokens of another image when an image id is given', () => {
    const own = tok('Ticovac', 100, 100, 80);
    const other = tok('Ticovac', 100, 300, 80, 20, { imageId: 'img2' });
    expect(matchText('Ticovac', [own, other]).kind).toBe('ambiguous');
    expect(matchText('Ticovac', [own, other], { imageId: 'img1' })).toEqual({
      kind: 'unique',
      match: { tokens: [own], pixelBox: own.pixelBox },
    });
    expect(matchText('Ticovac', [other], { imageId: 'img1' }).kind).toBe('none');
  });

  it('skips tokens with unusable boxes', () => {
    const bad = tok('Ticovac', Number.NaN, 100, 80);
    const zero = tok('Ticovac', 100, 300, 0);
    const good = tok('Ticovac', 100, 500, 80);
    expect(matchText('Ticovac', [bad, zero, good])).toEqual({ kind: 'unique', match: { tokens: [good], pixelBox: good.pixelBox } });
  });
});
