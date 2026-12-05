import { viewHeadingId } from '../../app/views';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REFERENCE_DATE } from '../../lib/config';
import type { VaccineId } from '../../types/api';
import { BOOL_FACTS, evidenceParts, factOfField, type Evidence, type Facts, type FactKey } from './model';
import { factText, type Lang } from './format';
import { COUNTER_NS } from './strings';
import type { MetaLists } from './useMeta';

interface Props {
  askText: string;
  evidence: Evidence;
  facts: Facts;
  vaccines: VaccineId[];
  openField: string | null;
  lang: Lang;
  meta: MetaLists | undefined;
  onSet: (field: string, value: unknown) => void;
  onEditQuestion: () => void;
  /** Shown in place of "all eight" when the question named only vaccines this tool does not assess. */
  vaccinesNote?: string | null;
}

/** Facts the pharmacist can change from the bar (the dose list comes from the booklet reader). */
const EDITABLE: (FactKey | 'vaccines')[] = [
  'vaccines',
  'age_years',
  'canton',
  'immunodeficiency',
  'conditions',
  'pregnant',
  'pregnancy_week',
  'due_date',
  'vaccination_record_available',
  'nursing_home_resident',
  'contact_with_risk_persons',
  'stays_in_tbe_area',
  'injury',
  'dt_basic_complete',
  'heart_failure_covid_criterion',
];

/**
 * The pharmacist's own sentence, with each word the engine read turned into a token that opens that fact's editor.
 * A fact changed after reading loses its token (the sentence no longer says it); its chip shows the new value.
 */
function Sentence({
  text,
  evidence,
  editing,
  onEdit,
}: {
  text: string;
  evidence: Evidence;
  editing: string | null;
  onEdit: (field: string) => void;
}) {
  const spans: [number, number, string][] = [];
  for (const [field, ev] of Object.entries(evidence)) {
    for (const part of evidenceParts(ev)) {
      const at = text.toLowerCase().indexOf(part.toLowerCase());
      if (at >= 0) spans.push([at, at + part.length, field]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const out: React.ReactNode[] = [];
  let at = 0;
  spans.forEach(([st, en, field], i) => {
    if (st < at) return;
    const target = field === 'age_years' || field === 'birth_date' ? 'age_years' : field;
    if (!(EDITABLE as string[]).includes(target)) {
      // a fact the bar cannot edit (dose history): marked as read, not a control
      out.push(
        text.slice(at, st),
        <mark key={i} className="cx-token cx-token--read">
          {text.slice(st, en)}
        </mark>,
      );
      at = en;
      return;
    }
    out.push(
      text.slice(at, st),
      <button
        key={i}
        type="button"
        className="cx-token"
        aria-expanded={editing === field}
        onClick={() => onEdit(target)}
      >
        {text.slice(st, en)}
        <svg className="cx-token-pen" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M10.5 2.5l3 3-8 8H2.5v-3z" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>,
    );
    at = en;
  });
  out.push(text.slice(at));
  return <>{out}</>;
}

/**
 * The case: the question as asked with the words the engine read marked, and every fact
 * as a chip that opens its editor. An open fact is shown as open, never filled in.
 */
export function FactBar({
  askText,
  evidence,
  facts,
  vaccines,
  openField,
  lang,
  meta,
  onSet,
  onEditQuestion,
  vaccinesNote = null,
}: Props) {
  const { t } = useTranslation(COUNTER_NS);
  const [editing, setEditing] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const openFact = openField ? factOfField(openField) : null;

  // an age known only as a birth date (from the booklet) is shown as that date in the age chip's place
  const byBirth = facts.age_years == null && !!facts.birth_date;
  const field = (k: string) => (k === 'age_years' && byBirth ? 'birth_date' : k);
  const value = (k: string): unknown => {
    if (k === 'vaccines') return vaccines;
    // "weakened immune system: yes" without a severity shows as yes, not as open
    if (k === 'immunodeficiency' && facts.immunodeficiency == null && facts.immunodeficiency_present != null)
      return facts.immunodeficiency_present ? true : 'none';
    return (facts as unknown as Record<string, unknown>)[field(k)];
  };
  const known = (k: string) => {
    const v = value(k);
    return k === 'vaccines' ? true : Array.isArray(v) ? k === 'conditions' : v !== null && v !== undefined;
  };
  const shown = EDITABLE.filter((k) => known(k) || k === openFact || k === editing || k in evidence);
  const hidden = EDITABLE.filter((k) => !shown.includes(k));

  const who = [
    facts.age_years != null
      ? t('ageYears', { n: facts.age_years })
      : byBirth
        ? factText('birth_date', facts.birth_date, t, lang, meta)
        : null,
    facts.canton ? (meta?.cantonName(facts.canton) ?? facts.canton) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="cx-case">
      <div className="cx-case-top">
        <h1 id={viewHeadingId('counter')} className="cx-sentence" tabIndex={-1}>
          {askText ? (
            <Sentence
              text={askText}
              evidence={evidence}
              editing={editing}
              onEdit={(f) => {
                setEditing(editing === f ? null : f);
                setMore(false);
              }}
            />
          ) : (
            who || t('title')
          )}
        </h1>
        {askText ? (
          <button type="button" className="cx-link cx-case-edit" onClick={onEditQuestion}>
            {t('editQuestion')}
          </button>
        ) : null}
      </div>
      <ul className="cx-chips" aria-label={t('facts')}>
        {shown.map((k) => {
          const v = value(k);
          const open = k !== 'vaccines' && (v === null || v === undefined);
          return (
            <li key={k}>
              <button
                type="button"
                className="cx-chip"
                data-open={open || undefined}
                data-asked={k === openFact || undefined}
                aria-expanded={editing === k}
                onClick={() => {
                  setEditing(editing === k ? null : k);
                  setMore(false);
                }}
              >
                <span className="cx-chip-k">
                  {k === 'vaccines' ? t('vaccines') : t(`fact.${field(k)}`)}
                </span>
                <span className="cx-chip-v">
                  {k === 'vaccines' && vaccinesNote && !vaccines.length ? vaccinesNote : factText(field(k), v, t, lang, meta)}
                </span>
              </button>
            </li>
          );
        })}
        {hidden.length ? (
          <li>
            <button
              type="button"
              className="cx-chip cx-chip--add"
              aria-expanded={more}
              onClick={() => {
                setMore(!more);
                setEditing(null);
              }}
            >
              + {t('addFact')}
            </button>
          </li>
        ) : null}
      </ul>
      {more ? (
        <ul className="cx-more">
          {hidden.map((k) => (
            <li key={k}>
              <button
                type="button"
                className="cx-link"
                onClick={() => {
                  setEditing(k);
                  setMore(false);
                }}
              >
                {t(`fact.${k}`)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? (
        <FactEditor
          key={editing}
          field={editing}
          value={value(editing)}
          meta={meta}
          lang={lang}
          onDone={(v, changed) => {
            setEditing(null);
            if (changed) onSet(editing, v);
          }}
        />
      ) : null}
    </div>
  );
}

function FactEditor({
  field,
  value,
  meta,
  lang,
  onDone,
}: {
  field: string;
  value: unknown;
  meta: MetaLists | undefined;
  lang: Lang;
  onDone: (v: unknown, changed: boolean) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const id = useId();
  const first = useRef<HTMLElement | null>(null);
  const [draft, setDraft] = useState<unknown>(value ?? null);
  useEffect(() => first.current?.focus(), []);
  const commit = (v: unknown) => onDone(v, JSON.stringify(v ?? null) !== JSON.stringify(value ?? null));
  const setFirst = (el: HTMLElement | null) => {
    if (el && !first.current) first.current = el;
  };

  const choices = (opts: { v: unknown; label: string }[]) => (
    <div className="cx-seg" role="group" aria-labelledby={id}>
      {opts.map((o, i) => (
        <button
          key={i}
          ref={i === 0 ? setFirst : undefined}
          type="button"
          aria-pressed={JSON.stringify(draft ?? null) === JSON.stringify(o.v)}
          onClick={() => commit(o.v)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );

  let control: React.ReactNode;
  if ((BOOL_FACTS as string[]).includes(field)) {
    control = choices([
      { v: true, label: t('yes') },
      { v: false, label: t('no') },
      { v: null, label: t('unknown') },
    ]);
  } else if (field === 'immunodeficiency') {
    control = choices([
      { v: 'none', label: t('imm.none') },
      { v: 'moderate', label: t('imm.moderate') },
      { v: 'severe', label: t('imm.severe') },
      { v: null, label: t('unknown') },
    ]);
  } else if (field === 'injury') {
    control = choices([
      { v: 'none', label: t('injury.none') },
      { v: 'clean_minor', label: t('injury.clean_minor') },
      { v: 'other_wound', label: t('injury.other_wound') },
      { v: null, label: t('unknown') },
    ]);
  } else if (field === 'canton') {
    control = (
      <select
        ref={setFirst}
        className="cx-select"
        aria-labelledby={id}
        value={(draft as string) ?? ''}
        onChange={(e) => commit(e.target.value || null)}
      >
        <option value="" disabled>
          {t('chooseCanton')}
        </option>
        {(meta?.cantons ?? []).map((c) => (
          <option key={c.code} value={c.code}>
            {c.name} ({c.code})
          </option>
        ))}
      </select>
    );
  } else if (field === 'vaccines' || field === 'conditions') {
    const list =
      (field === 'vaccines' ? meta?.vaccines.map((v) => ({ code: v.id, label: v.label })) : meta?.conditions) ?? [];
    const sel = new Set((draft as string[] | null) ?? []);
    control = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          commit([...sel]);
        }}
      >
        <fieldset className="cx-checks" aria-labelledby={id}>
          {list.map((c, i) => (
            <label key={c.code}>
              <input
                ref={i === 0 ? setFirst : undefined}
                type="checkbox"
                checked={sel.has(c.code)}
                onChange={(e) => {
                  const next = new Set(sel);
                  if (e.target.checked) next.add(c.code);
                  else next.delete(c.code);
                  setDraft([...next]);
                }}
              />
              <span>{c.label[lang] ?? c.code}</span>
            </label>
          ))}
        </fieldset>
        <div className="cx-inline">
          <button type="submit" className="cx-btn">
            {t('save')}
          </button>
          {field === 'conditions' ? (
            <button type="button" className="cx-btn cx-btn--quiet" onClick={() => commit(null)}>
              {t('unknown')}
            </button>
          ) : null}
        </div>
      </form>
    );
  } else {
    const isDate = field === 'due_date' || field === 'birth_date';
    control = (
      <form
        className="cx-inline"
        onSubmit={(e) => {
          e.preventDefault();
          const raw = String(draft ?? '').trim();
          commit(raw === '' ? null : isDate ? raw : Number(raw));
        }}
      >
        <input
          ref={setFirst}
          className="cx-input"
          aria-labelledby={id}
          type={isDate ? 'date' : 'number'}
          min={isDate ? (field === 'due_date' ? REFERENCE_DATE : undefined) : field === 'pregnancy_week' ? 1 : 0}
          max={isDate ? (field === 'birth_date' ? REFERENCE_DATE : undefined) : field === 'pregnancy_week' ? 42 : 120}
          value={draft == null ? '' : String(draft)}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="cx-btn">
          {t('save')}
        </button>
      </form>
    );
  }

  return (
    <div className="cx-editor" onKeyDown={(e) => e.key === 'Escape' && onDone(value, false)}>
      <p id={id} className="cx-editor-k">
        {field === 'vaccines' ? t('chooseVaccines') : t(`fact.${field}`)}
      </p>
      {control}
    </div>
  );
}
