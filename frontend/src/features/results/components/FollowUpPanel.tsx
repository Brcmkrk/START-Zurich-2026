import { useId, useMemo, useState, type FormEvent, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleQuestionMark, Search } from 'lucide-react';
import { Button, Field, TextInput } from '../../../components/ui';
import { isIsoDate } from '../../../lib/date';
import type { Question, QuestionOption } from '../../../types/api';
import type { AssessmentResult, Dimension, DimensionResult } from '../types';
import { DIMENSION_LABEL_KEY, EngineText } from './DimensionList';
import { vaccineDisplayName } from './VaccineRow';

/** Option lists longer than this get a filter field and a scrollable list instead of a row of buttons. */
const COMPACT_LIMIT = 8;

/** Fields the engine asks without options (contract: birth_date, due_date; /api/ask: history[i].date). */
function isDateField(field: string): boolean {
  return field === 'birth_date' || field === 'due_date' || /^history\[\d+\]\.date$/.test(field);
}

/** The engine's `changes` path suffix -> the dimension it names. */
const CHANGE_PATH: Record<string, Dimension> = {
  status: 'status',
  recommended: 'recommendation',
  pharmacy: 'pharmacy',
  'coverage.today': 'coverage_today',
  'coverage.from_2027_01_01': 'coverage_2027',
};

const OPEN_DIMENSIONS: Dimension[] = ['status', 'recommendation', 'pharmacy', 'coverage_today', 'coverage_2027', 'medical_order'];

/** Case- and accent-insensitive match for the option filter. */
function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export interface FollowUpPanelProps {
  result: AssessmentResult;
  /** The offline recording cannot be answered: the options are shown but disabled. */
  replay: boolean;
  /** `value` goes to the engine for `result.follow_up.field`; `label` is what was chosen, as shown. */
  onAnswer: (question: Question, value: unknown, label: string) => void;
}

/**
 * The engine's decisive follow-up question and the cells it left open. The question text and option labels come
 * from the engine (plain text). "Unknown" and "not answered" stay distinct: Unknown is noted here and not sent,
 * because the engine already treats a missing fact as unknown. Results that do not depend on the answer stay
 * visible below. Renders nothing when there is neither a question nor an open cell.
 */
export function FollowUpPanel({ result, replay, onAnswer }: FollowUpPanelProps): JSX.Element | null {
  const { t } = useTranslation();
  const baseId = useId();
  const question = result.follow_up;
  const openCells = useMemo(
    () =>
      result.vaccines
        .filter((v) => v.evaluated)
        .map((v) => ({
          vaccine: v,
          cells: OPEN_DIMENSIONS.flatMap((d) => {
            const cell = v[d];
            return cell?.open ? [[d, cell] as [Dimension, DimensionResult]] : [];
          }),
        }))
        .filter((e) => e.cells.length > 0),
    [result.vaccines],
  );
  if (!question && openCells.length === 0) return null;

  return (
    <section aria-labelledby={`${baseId}-title`} className="rounded-md border border-l-4 border-info bg-info-soft p-4">
      <h3 id={`${baseId}-title`} className="flex items-center gap-2 text-lg font-semibold leading-snug text-ink">
        <CircleQuestionMark aria-hidden="true" className="size-5 shrink-0 text-info" />
        {question ? t('followUp.title') : t('followUp.incompleteTitle')}
      </h3>

      {question && (
        <QuestionBlock
          // A new question (or a new decision) starts with an empty answer.
          key={`${result.assessment_id}-${question.field}`}
          result={result}
          question={question}
          replay={replay}
          onAnswer={(value, label) => onAnswer(question, value, label)}
        />
      )}

      {openCells.length > 0 && (
        <div className="mt-4 border-t border-info/40 pt-3">
          <h4 className="font-semibold text-ink">{t('followUp.openTitle')}</h4>
          <ul className="mt-2 space-y-3">
            {openCells.map(({ vaccine, cells }) => (
              <li key={vaccine.vaccine_id}>
                <p className="font-semibold text-ink">{vaccineDisplayName(t, vaccine)}</p>
                <ul className="mt-1 space-y-2 pl-4">
                  {cells.map(([d, cell]) => (
                    <li key={d} className="text-[15px] leading-snug">
                      <p className="text-ink">
                        <span className="font-semibold">{t(DIMENSION_LABEL_KEY[d])}:</span> {t('results.open')}
                      </p>
                      {cell.reason && (
                        <p className="text-ink">
                          <span className="text-ink-muted">{t('followUp.why')} </span>
                          <EngineText as="span" text={cell.reason} lang={cell.reasonLanguage} />
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[15px] text-ink">
            <span className="font-semibold">{t('followUp.verify')} </span>
            {question ? t('followUp.verifyQuestion') : t('followUp.verifyGeneric')}
          </p>
        </div>
      )}

      <p className="mt-3 text-[15px] text-ink-muted">{t('followUp.partialNote')}</p>
    </section>
  );
}

interface QuestionBlockProps {
  result: AssessmentResult;
  question: Question;
  replay: boolean;
  onAnswer: (value: unknown, label: string) => void;
}

function QuestionBlock({ result, question, replay, onAnswer }: QuestionBlockProps): JSX.Element {
  const { t } = useTranslation();
  const baseId = useId();
  const textId = `${baseId}-text`;
  const [unknown, setUnknown] = useState(false);
  const options = question.options ?? [];
  const isList = question.field === 'conditions';
  const changes = groupChanges(question.changes ?? [], result, t);

  return (
    <div className="mt-2 space-y-3">
      <p className="text-[15px] text-ink-muted">{t('followUp.intro')}</p>
      <div>
        <EngineText id={textId} text={question.text} lang={result.language} className="font-semibold text-ink" />
        <p className="text-[15px] text-ink-muted [overflow-wrap:anywhere]">{t('followUp.field', { field: question.field })}</p>
      </div>

      <p className="text-[15px] text-ink" aria-live="polite">
        <span className="font-semibold">{t('followUp.answerStatus')} </span>
        {unknown ? t('followUp.unknownRecorded') : t('followUp.unanswered')}
      </p>

      {unknown ? (
        <Button variant="secondary" disabled={replay} onClick={() => setUnknown(false)}>
          {t('followUp.changeAnswer')}
        </Button>
      ) : (
        <>
          {isList && options.length > 0 ? (
            <ChecklistAnswer options={options} textId={textId} disabled={replay} onAnswer={onAnswer} />
          ) : options.length > COMPACT_LIMIT ? (
            <FilteredChoice options={options} textId={textId} disabled={replay} onAnswer={onAnswer} />
          ) : options.length > 0 ? (
            <div role="group" aria-labelledby={textId} lang={result.language} className="flex flex-wrap gap-2">
              {options.map((o, i) => (
                <Button key={i} variant="secondary" disabled={replay} onClick={() => onAnswer(o.value, o.label)}>
                  {o.label}
                </Button>
              ))}
            </div>
          ) : (
            <FreeAnswer field={question.field} textId={textId} disabled={replay} onAnswer={onAnswer} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" disabled={replay} onClick={() => setUnknown(true)}>
              {t('followUp.unknown')}
            </Button>
            <span className="text-[15px] text-ink-muted">{t('followUp.unknownHint')}</span>
          </div>
        </>
      )}

      {replay && <p className="text-[15px] text-ink-muted">{t('followUp.replayDisabled')}</p>}

      {changes.length > 0 && (
        <div>
          <p className="text-[15px] font-semibold text-ink">{t('followUp.changes')}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[15px] text-ink">
            {changes.map(([vaccine, parts]) => (
              <li key={vaccine}>
                <span className="font-semibold">{vaccine}:</span> {parts.join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** "covid19.coverage.today", "covid19.pharmacy" -> [["COVID-19", ["Kostenübernahme …", "Impfbefugnis …"]]]. */
function groupChanges(
  paths: string[],
  result: AssessmentResult,
  t: (key: string, opts?: Record<string, unknown>) => string,
): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const dot = path.indexOf('.');
    const id = dot < 0 ? path : path.slice(0, dot);
    const rest = dot < 0 ? '' : path.slice(dot + 1);
    const vaccine = result.vaccines.find((v) => v.vaccine_id === id);
    const name = vaccine ? vaccineDisplayName(t, vaccine) : t(`vaccines.${id}`, { defaultValue: id });
    const dimension = CHANGE_PATH[rest];
    const part = dimension ? t(DIMENSION_LABEL_KEY[dimension]) : rest; // an unknown path is shown as sent
    const list = groups.get(name) ?? [];
    if (part && !list.includes(part)) list.push(part);
    groups.set(name, list);
  }
  return [...groups];
}

interface AnswerProps {
  textId: string;
  disabled: boolean;
  onAnswer: (value: unknown, label: string) => void;
}

function OptionFilter({
  id,
  query,
  setQuery,
  shown,
  total,
}: {
  id: string;
  query: string;
  setQuery: (q: string) => void;
  shown: number;
  total: number;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <label htmlFor={id} className="mb-1 flex items-center gap-1.5 text-[15px] font-semibold text-ink">
        <Search aria-hidden="true" className="size-4 shrink-0" />
        {t('followUp.search')}
      </label>
      <TextInput id={id} type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      <p className="mt-1 text-[15px] text-ink-muted" aria-live="polite">
        {t('followUp.searchCount', { shown, total })}
      </p>
    </div>
  );
}

function useFiltered(options: QuestionOption[], query: string) {
  return useMemo(() => {
    const q = normalize(query.trim());
    return options.map((o, index) => ({ o, index })).filter(({ o }) => !q || normalize(o.label).includes(q));
  }, [options, query]);
}

/** A list answer (conditions): several can be ticked; "None of these" sends an empty list. */
function ChecklistAnswer({ options, textId, disabled, onAnswer }: AnswerProps & { options: QuestionOption[] }) {
  const { t } = useTranslation();
  const baseId = useId();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const shown = useFiltered(options, query);

  function toggle(index: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function apply() {
    const chosen = options.filter((_, i) => selected.has(i));
    onAnswer(
      chosen.map((o) => o.value),
      chosen.map((o) => o.label).join(', '),
    );
  }

  return (
    <div className="space-y-2">
      {options.length > COMPACT_LIMIT && (
        <OptionFilter id={`${baseId}-filter`} query={query} setQuery={setQuery} shown={shown.length} total={options.length} />
      )}
      <fieldset aria-labelledby={textId} className="max-h-72 overflow-y-auto rounded-sm border border-line bg-surface p-2">
        {shown.length === 0 && <p className="p-2 text-[15px] text-ink-muted">{t('followUp.noMatch')}</p>}
        {shown.map(({ o, index }) => {
          const id = `${baseId}-opt-${index}`;
          return (
            <div key={index} className="flex min-h-11 items-center gap-2 px-1">
              <input
                id={id}
                type="checkbox"
                className="size-5 shrink-0 accent-primary"
                checked={selected.has(index)}
                disabled={disabled}
                onChange={() => toggle(index)}
              />
              <label htmlFor={id} className="text-ink">
                {o.label}
              </label>
            </div>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={disabled || selected.size === 0} onClick={apply}>
          {t('followUp.applySelection', { n: selected.size })}
        </Button>
        <Button variant="secondary" disabled={disabled} onClick={() => onAnswer([], t('followUp.noneOfThese'))}>
          {t('followUp.noneOfThese')}
        </Button>
      </div>
    </div>
  );
}

/** A single choice from a long list: filter field plus a scrollable list of buttons. */
function FilteredChoice({ options, textId, disabled, onAnswer }: AnswerProps & { options: QuestionOption[] }) {
  const { t } = useTranslation();
  const baseId = useId();
  const [query, setQuery] = useState('');
  const shown = useFiltered(options, query);
  return (
    <div className="space-y-2">
      <OptionFilter id={`${baseId}-filter`} query={query} setQuery={setQuery} shown={shown.length} total={options.length} />
      <div role="group" aria-labelledby={textId} className="max-h-72 space-y-1 overflow-y-auto rounded-sm border border-line bg-surface p-2">
        {shown.length === 0 && <p className="p-2 text-[15px] text-ink-muted">{t('followUp.noMatch')}</p>}
        {shown.map(({ o, index }) => (
          <Button key={index} variant="secondary" fullWidth className="justify-start text-left" disabled={disabled} onClick={() => onAnswer(o.value, o.label)}>
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** A date (birth_date, due_date, a dose date) or a whole number, typed by the pharmacist. */
function FreeAnswer({ field, textId, disabled, onAnswer }: AnswerProps & { field: string }) {
  const { t } = useTranslation();
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const dateInput = isDateField(field);

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = draft.trim();
    if (dateInput) {
      if (!isIsoDate(value)) {
        setError(t('validation.invalidDate'));
        return;
      }
      setError(null);
      onAnswer(value, value);
      return;
    }
    if (!/^\d{1,3}$/.test(value)) {
      setError(t('followUp.invalidNumber'));
      return;
    }
    setError(null);
    onAnswer(Number(value), value);
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1 basis-48">
        <Field id={inputId} label={t('followUp.answerLabel')} error={error ?? undefined}>
          <TextInput
            id={inputId}
            type={dateInput ? 'date' : 'text'}
            inputMode={dateInput ? undefined : 'numeric'}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={disabled}
            invalid={Boolean(error)}
            aria-describedby={[textId, error ? `${inputId}-error` : null].filter(Boolean).join(' ')}
          />
        </Field>
      </div>
      <Button type="submit" variant="primary" disabled={disabled || draft.trim() === ''}>
        {t('followUp.apply')}
      </Button>
    </form>
  );
}
