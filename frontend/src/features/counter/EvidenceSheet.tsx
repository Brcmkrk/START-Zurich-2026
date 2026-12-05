import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Citation, Decision } from '../../types/api';
import { toneOf, verdictOf, type RowKey } from './model';
import { keepPunct } from './format';
import { COUNTER_NS } from './strings';
import { Glyph } from './Glyph';
import type { Selection } from './AnswerSheet';

interface Props {
  decision: Decision;
  selection: Selection | null;
  rowLabel: (r: RowKey) => string;
  onClose: () => void;
}

const SHEET_MIN = 360;
const PHONE = 720;

/**
 * Dock the sheet where it leaves the explained answer visible: on the right while a readable sheet fits beside the
 * answer, else on the left, else at the bottom. Phones keep the full screen.
 */
type Dock = 'right' | 'left' | 'bottom';

function place(d: HTMLDialogElement, cell: HTMLElement | null): Dock {
  const w = window.innerWidth;
  const c = cell?.getBoundingClientRect();
  let dock: Dock = 'right';
  let room = w;
  if (c && w > PHONE) {
    if (w - c.right >= SHEET_MIN) room = w - c.right;
    else if (c.left >= SHEET_MIN) {
      dock = 'left';
      room = c.left;
    }
    else dock = 'bottom';
  }
  d.dataset.dock = dock;
  d.style.setProperty('--sheet-room', `${Math.floor(room)}px`);
  return dock;
}

/** A bottom sheet (the page gets room below it in CSS while it is open): scroll the answer to just above it. */
function keepAbove(d: HTMLDialogElement, cell: HTMLElement) {
  const top = window.innerHeight - d.getBoundingClientRect().height - 16;
  const c = cell.getBoundingClientRect();
  const by = c.height > top - 16 ? c.top - 16 : c.bottom - top;
  if (by > 0) window.scrollBy({ top: by, behavior: 'instant' });
}

/**
 * The source behind one answer: the reason and every cited passage with its document, version, page and section, then
 * the engine's rule id folded away as a technical reference, in a modal side sheet (native <dialog>: focus is trapped
 * and Escape closes it).
 */
export function EvidenceSheet({ decision, selection, rowLabel, onClose }: Props) {
  const { t } = useTranslation(COUNTER_NS);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (selection && !d.open) {
      // Keep the answer it explains in view. The cell is found by its key: Safari and Firefox on macOS leave focus
      // where it was on a mouse click, so the focused control is only a fallback (the 'calc' link has no cell).
      const key = selection.row === 'coadmin' ? 'coadministration' : `${selection.vaccine}.${selection.row}`;
      const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const cell =
        document.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ??
        from?.closest<HTMLElement>('[data-key]') ??
        from;
      const dock = place(d, cell);
      d.showModal();
      if (dock === 'bottom' && cell) keepAbove(d, cell);
      else if (cell) {
        cell.scrollIntoView({ block: 'nearest' });
        // scrolling stops on whole pixels: a cell at a fractional offset can end a fraction of a pixel outside
        const r = cell.getBoundingClientRect();
        if (r.top < 0) window.scrollBy({ top: Math.floor(r.top), behavior: 'instant' });
        else if (r.bottom > window.innerHeight) window.scrollBy({ top: Math.ceil(r.bottom - window.innerHeight), behavior: 'instant' });
      }
    }
    if (!selection && d.open) d.close();
  }, [selection]);

  const v = selection ? decision.vaccines.find((x) => x.vaccine === selection.vaccine) : undefined;
  const isCalc = selection?.row === 'calc';
  const verdict =
    v && selection && !isCalc && selection.row !== 'coadmin'
      ? verdictOf(v, selection.row as RowKey)
      : selection?.row === 'coadmin'
        ? (decision.coadministration ?? undefined)
        : undefined;

  return (
    <dialog
      ref={ref}
      className="cx-sheet-dialog"
      aria-labelledby="cx-ev-title"
      // the close event comes a task after Escape: a sheet already reopened for another answer by then stays open
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {selection && (v || selection.row === 'coadmin') ? (
        <div className="cx-ev">
          <header className="cx-ev-head">
            <p className="cx-ev-kicker">{v?.label ?? t('sameVisit')}</p>
            <h2 id="cx-ev-title" className="cx-ev-title">
              {isCalc
                ? t('calcTitle')
                : selection.row === 'coadmin'
                  ? t('sameVisit')
                  : rowLabel(selection.row as RowKey)}
            </h2>
            <button type="button" className="cx-close" onClick={onClose} aria-label={t('close')}>
              <svg viewBox="0 0 18 18" aria-hidden="true">
                <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
          </header>
          {isCalc && v ? (
            <>
              <ol className="cx-calc">
                {v.calculation.map((c, i) => (
                  <li key={i}>
                    <span className="cx-calc-step">{c.step}</span>
                    <span className="cx-calc-val">{c.value}</span>
                  </li>
                ))}
              </ol>
              <RuleRef refs={v.calculation.flatMap((c, i) => (c.rule_id ? [{ id: c.rule_id, step: i + 1 }] : []))} />
            </>
          ) : verdict ? (
            <>
              <p className="cx-ev-answer" data-tone={toneOf(verdict.value)}>
                <Glyph tone={toneOf(verdict.value)} />
                <span>{t(`value.${verdict.value}`, { defaultValue: verdict.value })}</span>
              </p>
              <p className="cx-ev-reason">{keepPunct(verdict.reason)}</p>
              <h3 className="cx-ev-sub">{verdict.citations.length > 1 ? t('sources') : t('source')}</h3>
              <ul className="cx-ev-cites">
                {verdict.citations.map((c, i) => (
                  <CiteCard key={i} c={c} />
                ))}
              </ul>
              {verdict.rule_id ? <RuleRef refs={[{ id: verdict.rule_id }]} /> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}

/**
 * The engine's rule id(s), verbatim, folded under "Technical details" after the explanation: a reference for audits and
 * support, never described here (what a rule means comes only from the engine's reason, steps and sources).
 */
function RuleRef({ refs }: { refs: { id: string; step?: number }[] }) {
  const { t } = useTranslation(COUNTER_NS);
  if (refs.length === 0) return null;
  const stepped = refs.some((r) => r.step != null);
  return (
    <details className="cx-tech">
      <summary className="cx-tech-sum">{t('ruleRef.details')}</summary>
      <div className="cx-tech-body">
        <p className="cx-tech-label">{t('ruleRef.label')}</p>
        {stepped ? (
          <dl className="cx-tech-list">
            {refs.map((r, i) => (
              <div key={i}>
                <dt>{t('ruleRef.step', { n: String(r.step).padStart(2, '0') })}</dt>
                <dd className="cx-rule">{r.id}</dd>
              </div>
            ))}
          </dl>
        ) : (
          refs.map((r, i) => (
            <p key={i} className="cx-rule">
              {r.id}
            </p>
          ))
        )}
        <p className="cx-tech-hint">{t('ruleRef.hint')}</p>
      </div>
    </details>
  );
}

/**
 * One cited passage. In a French answer a plan passage arrives with the same passage from the French edition
 * (quote_local): that edition leads with its own title, version, page and link, and the original German passage
 * stays folded beneath it, so the pharmacist reads the source in the answer's language and can still check the original.
 */
function CiteCard({ c }: { c: Citation }) {
  const { t } = useTranslation(COUNTER_NS);
  const where = (page: number | null | undefined) =>
    [page != null ? `${t('page')} ${page}` : null, c.section].filter(Boolean).join(' · ');
  const local = c.quote_local && c.doc_local ? c.doc_local : null;
  const lead = local
    ? { title: local.title, version: local.version, page: c.page_local, quote: c.quote_local, url: local.url, lang: 'fr' }
    : { title: c.title, version: c.version, page: c.page, quote: c.quote, url: c.url, lang: 'de' };
  const w = where(lead.page);
  return (
    <li className="cx-cite-card">
      <p className="cx-cite-doc">
        <span className="cx-cite-title">{lead.title}</span>
        <span className="cx-cite-meta">
          {lead.version}
          {w ? ` · ${w}` : ''}
        </span>
      </p>
      <blockquote className="cx-quote" lang={lead.lang}>
        {lead.quote}
      </blockquote>
      {lead.url ? (
        <a className="cx-link" href={lead.url} target="_blank" rel="noreferrer noopener">
          {t('openSource')}
        </a>
      ) : null}
      {local ? (
        <details className="cx-cite-orig">
          <summary>{t('otherEdition')}</summary>
          <p className="cx-cite-meta">
            {[c.title, c.version, where(c.page)].filter(Boolean).join(' · ')}
          </p>
          <blockquote className="cx-quote" lang="de">
            {c.quote}
          </blockquote>
          {c.url ? (
            <a className="cx-link" href={c.url} target="_blank" rel="noreferrer noopener">
              {t('openOtherEdition')}
            </a>
          ) : null}
        </details>
      ) : null}
    </li>
  );
}
