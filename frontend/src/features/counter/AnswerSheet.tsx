import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Decision, VaccineDecision, Verdict } from '../../types/api';
import { cellKey, groupCitations, ROWS, statusTone, toneOf, verdictOf, type RowKey, type Tone } from './model';
import { fmtDate, type Lang, keepPunct } from './format';
import { COUNTER_NS } from './strings';
import { Glyph } from './Glyph';
import type { MetaLists } from './useMeta';
import { headTone, statusChip } from './statusChip';

/** Statuses the "recommended" row already says in words; the header pill would only repeat it. */
const REPEATS_ROW_ONE = new Set(['info_missing', 'on_request', 'not_recommended']);

/** The key in the sheet's empty corner: one line per answer colour and shape. */
const KEY: Tone[] = ['yes', 'cond', 'later', 'open', 'no', 'stop'];

export interface Selection {
  vaccine: string;
  row: RowKey | 'calc' | 'coadmin';
}

interface Props {
  decision: Decision;
  lang: Lang;
  canton: string | null;
  meta: MetaLists | undefined;
  changed: Set<string>;
  /** Cells the hovered or focused answer would change, with their value after it. */
  preview: { keys: Set<string>; next: Map<string, string> } | null;
  /** Cells the open question can still change. */
  asked: Set<string>;
  busy: boolean;
  onOpen: (sel: Selection) => void;
}

/**
 * The answer sheet: one column per vaccine, four questions per column, each answered in plain words with its source.
 * Desktop aligns the four questions across columns (CSS subgrid); narrow screens stack one card per vaccine.
 */
export function AnswerSheet({ decision, lang, canton, meta, changed, preview, asked, busy, onOpen }: Props) {
  const { t } = useTranslation(COUNTER_NS);
  const rowLabel = (r: RowKey) =>
    r === 'recommended'
      ? t('rowRec')
      : r === 'pharmacy'
        ? t('rowPh')
        : r === 'coverage.today'
          ? t('rowToday')
          : t('row27');
  const rowSub = (r: RowKey) =>
    r === 'recommended'
      ? t('rowRecSub')
      : r === 'pharmacy'
        ? canton
          ? t('rowPhSub', { canton: meta?.cantonName(canton) ?? canton })
          : t('rowPhSubNone')
        : r === 'coverage.today'
          ? t('rowTodaySub', { date: fmtDate(decision.today, lang) })
          : t('row27Sub');
  const n = decision.vaccines.length;
  const wrap = useRef<HTMLDivElement>(null);
  // The columns wholly in view (null until measured). Fewer than all: the sheet scrolls, and the vaccine row shows.
  const [inView, setInView] = useState<Set<string> | null>(null);
  const ids = decision.vaccines.map((v) => v.vaccine).join(',');
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const labels = el.querySelector<HTMLElement>('.cx-labels');
    const io = new IntersectionObserver(
      (entries) =>
        setInView((prev) => {
          const next = new Set(prev ?? []);
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.vaccine ?? '';
            if (e.intersectionRatio > 0.98) next.add(id);
            else next.delete(id);
          }
          return next;
        }),
      // the sticky question labels cover the sheet's left edge: a column under them is not in view
      {
        root: el,
        rootMargin: `0px 0px 0px -${labels?.offsetWidth ?? 0}px`,
        threshold: [0, 0.5, 0.98, 1],
      },
    );
    el.querySelectorAll('.cx-vx').forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [ids]);
  // count only this case's vaccines: the set can still hold ids from the previous case
  const shown = decision.vaccines.filter((v) => inView?.has(v.vaccine)).length;
  const scrolls = inView !== null && shown < n;
  const go = (id: string) => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    wrap.current?.querySelector<HTMLElement>(`.cx-vx[data-vaccine="${id}"]`)?.scrollIntoView({
      behavior: reduce ? 'auto' : 'smooth',
      inline: 'start',
      block: 'nearest',
    });
  };

  return (
    <>
      {scrolls ? (
        <nav className="cx-vnav" aria-label={t('vaccineNav', { count: n })}>
          {decision.vaccines.map((v) => {
            // the same tone as the column's status chip: a doctor-order case is amber here too, never green
            const tone = headTone(v, REPEATS_ROW_ONE);
            return (
              <button
                key={v.vaccine}
                type="button"
                className="cx-vnav-item"
                data-tone={tone}
                aria-current={inView?.has(v.vaccine) || undefined}
                onClick={() => go(v.vaccine)}
              >
                <Glyph tone={tone} />
                {v.label ?? v.vaccine}
              </button>
            );
          })}
        </nav>
      ) : null}
      <div className="cx-sheet-wrap" ref={wrap} data-many={scrolls || undefined}>
        <div className="cx-sheet" style={{ ['--n' as string]: n }} aria-busy={busy || undefined}>
          <div className="cx-labels" aria-hidden="true">
            <div className="cx-labels-head">
              <ul className="cx-key">
                {KEY.map((k) => (
                  <li key={k} data-tone={k}>
                    <Glyph tone={k} />
                    {t(`key.${k}`)}
                  </li>
                ))}
              </ul>
            </div>
            {ROWS.map((r) => (
              <div
                key={r}
                className="cx-label"
                style={{ ['--row' as string]: ROWS.indexOf(r) + 1 }}
                data-reform={r === 'coverage.from_2027_01_01' || undefined}
              >
                <span className="cx-label-q">{rowLabel(r)}</span>
                <span className="cx-label-sub">{rowSub(r)}</span>
              </div>
            ))}
          </div>
          {decision.vaccines.map((v, col) => (
            <VaccineColumn
              key={v.vaccine}
              col={col}
              v={v}
              lang={lang}
              changed={changed}
              preview={preview}
              asked={asked}
              rowLabel={rowLabel}
              onOpen={onOpen}
            />
          ))}
        </div>
      </div>
    </>
  );
}

function VaccineColumn({
  col,
  v,
  lang,
  changed,
  preview,
  asked,
  rowLabel,
  onOpen,
}: {
  col: number;
  v: VaccineDecision;
  lang: Lang;
  changed: Set<string>;
  preview: Props['preview'];
  asked: Set<string>;
  rowLabel: (r: RowKey) => string;
  onOpen: (sel: Selection) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const tone = statusTone(v.status);
  const chip = statusChip(v, tone, REPEATS_ROW_ONE);
  const headId = `vx-${v.vaccine}`;
  return (
    <section className="cx-vx" aria-labelledby={headId} data-vaccine={v.vaccine} style={{ ['--col' as string]: col }}>
      <header className="cx-vx-head">
        <h3 id={headId} className="cx-vx-name">
          {v.label ?? v.vaccine}
        </h3>
        {chip === null ? null : (
          <p className="cx-status" data-tone={chip.tone} data-note={v.status_note ?? undefined}>
            <Glyph tone={chip.tone} />
            <span>{chip.text ?? t(`status.${v.status}`)}</span>
            {v.next_due && v.status === 'due_later' ? (
              <span className="cx-status-date">{t('nextDue', { date: fmtDate(v.next_due, lang) })}</span>
            ) : null}
          </p>
        )}
        {v.calculation?.length ? (
          <button type="button" className="cx-link" onClick={() => onOpen({ vaccine: v.vaccine, row: 'calc' })}>
            {t('calc')}
          </button>
        ) : null}
      </header>
      {ROWS.map((r, row) => {
        const verdict = verdictOf(v, r);
        const key = cellKey(v.vaccine, r);
        return (
          <Cell
            key={r}
            row={row + 1}
            cellKey={key}
            label={rowLabel(r)}
            verdict={verdict}
            changed={changed.has(key)}
            asked={asked.has(key)}
            ghost={preview?.keys.has(key) ? (preview.next.get(key) ?? null) : null}
            reform={r === 'coverage.from_2027_01_01'}
            onOpen={() => onOpen({ vaccine: v.vaccine, row: r })}
          />
        );
      })}
      {v.conflicts?.length ? (
        <p className="cx-conflict">
          <strong>{t('conflict')}:</strong>{' '}
          {v.conflicts.map((c, i) => (
            <span key={i}>
              {t('conflictWins', {
                winner: c.winner.title,
                loser: c.loser.title,
              })}{' '}
              ({t(c.precedence_rule)})
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}

function Cell({
  row,
  cellKey: key,
  label,
  verdict,
  changed,
  asked,
  ghost,
  reform,
  onOpen,
}: {
  row: number;
  cellKey: string;
  label: string;
  verdict: Verdict | undefined;
  changed: boolean;
  asked: boolean;
  ghost: string | null;
  reform: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const order = { ['--row' as string]: row };
  if (!verdict) return <div className="cx-cell" data-key={key} style={order} />;
  const tone = toneOf(verdict.value);
  const groups = groupCitations(verdict.citations);
  return (
    <div
      className="cx-cell"
      style={order}
      data-key={key}
      data-tone={tone}
      data-changed={changed || undefined}
      data-asked={asked || undefined}
      data-ghost={ghost != null || undefined}
      data-reform={reform || undefined}
    >
      <span className="cx-cell-q">{label}</span>
      <button type="button" className="cx-answer" onClick={onOpen} aria-describedby={`${key}-why`}>
        <Glyph tone={tone} />
        <span className="cx-answer-word">{t(`value.${verdict.value}`, { defaultValue: verdict.value })}</span>
        {ghost != null ? (
          <span className="cx-ghost">
            <span aria-hidden="true">→ </span>
            {t(`value.${ghost}`, { defaultValue: ghost })}
          </span>
        ) : null}
      </button>
      <p id={`${key}-why`} className="cx-why">
        {keepPunct(verdict.reason)}
      </p>
      <p className="cx-cites">
        {groups.map((g) => (
          <button key={g.key} type="button" className="cx-cite" onClick={onOpen}>
            {t(`doc.${g.doc}`, { defaultValue: g.doc })}
            {g.pages ? ` · ${t('page')} ${g.pages}` : ''}
          </button>
        ))}
      </p>
    </div>
  );
}
