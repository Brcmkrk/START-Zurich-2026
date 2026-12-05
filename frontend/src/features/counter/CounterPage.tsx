import { InstallButton } from '../../components/layout/InstallButton';
import { viewHeadingId } from '../../app/views';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Verdict } from '../../types/api';
import { currentLocale, LOCALE_TO_API, setLocale, type Locale } from '../../i18n';
import { LanguageSwitcher } from '../../components/layout/LanguageSwitcher';
import { REFERENCE_DATE } from '../../lib/config';
import type { View } from '../../app/views';
import { AnswerSheet, type Selection } from './AnswerSheet';
import { PatientSheet } from './PatientSheet';
import { EvidenceSheet } from './EvidenceSheet';
import { FactBar } from './FactBar';
import { OpenQuestion } from './OpenQuestion';
import { Glyph } from './Glyph';
import { Mark } from './Mark';
import { AnswerReel } from './AnswerReel';
import { BookletPanel, BookletPick } from './BookletPanel';
import { factName, factText, fmtDate, type Lang, keepPunct } from './format';
import { groupCitations, ROWS, toneOf, verdictOf, type RowKey } from './model';
import { COUNTER_NS, EXAMPLES } from './strings';
import { useCounter } from './useCounter';
import { useMeta } from './useMeta';
import '@fontsource-variable/archivo/wdth.css';
import './counter.css';

const API_LOCALE: Record<Lang, Locale> = {
  de: 'de-CH',
  fr: 'fr-CH',
  en: 'en-CH',
};

/**
 * The counter screen: the pharmacist types what the person asks, the engine reads it, and the screen answers the
 * case's own questions per vaccine (recommended, here at the pharmacy, paid today, paid from 2027) with the one
 * missing fact that can still change them. Every value and citation comes from the engine.
 */
export function CounterPage({ onNavigate }: { onNavigate?: (v: View) => void }) {
  const { t, i18n } = useTranslation(COUNTER_NS);
  const { t: tApp } = useTranslation();
  const lang = LOCALE_TO_API[currentLocale()] as Lang;
  const meta = useMeta();
  const { s, ask, setFact, answer, reset, retry, addBooklet } = useCounter(lang);
  const [composing, setComposing] = useState(true);
  const [draft, setDraft] = useState('');
  /** Booklet scans chosen while composing: read once the case starts, with or without a typed question. */
  const [attached, setAttached] = useState<File[]>([]);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const askId = useId();
  void i18n.language; // re-render on language change

  const started = !!s.askText || s.booklet.pages > 0 || s.booklet.reading;
  const hasCase = started && !composing;
  const q = s.decision?.question ?? null;
  const openCount = s.decision
    ? s.decision.vaccines.reduce(
        (n, v) => n + ROWS.filter((r) => toneOf(verdictOf(v, r)?.value ?? '') === 'open').length,
        0,
      )
    : 0;
  const asked = useMemo(() => new Set(q?.changes ?? []), [q]);
  const preview = previewIdx != null && s.previews?.[previewIdx] ? s.previews[previewIdx]! : null;

  // a new question clears any preview; answering moves focus back to the next question
  useEffect(() => setPreviewIdx(null), [s.decision]);

  /**
   * Switches between composing and the case. Where the browser supports view transitions, the typed question morphs
   * into the case heading (both carry view-transition-name: cx-question); focus then goes to the new view's heading.
   */
  function show(compose: boolean) {
    const focusHeading = () => document.getElementById(viewHeadingId('counter'))?.focus();
    if (!document.startViewTransition) {
      setComposing(compose);
      requestAnimationFrame(focusHeading);
      return;
    }
    // A transition can be skipped (viewport resized by a phone keyboard, a second transition): the state change
    // has still happened, so the rejections are expected and focus still moves.
    const vt = document.startViewTransition(() => flushSync(() => setComposing(compose)));
    vt.ready.catch(() => undefined);
    vt.finished.catch(() => undefined).then(focusHeading);
  }

  const canSend = (draft.trim() !== '' || attached.length > 0) && !s.busy && !s.booklet.reading;

  /** Starts the case from the typed question, the attached scans, or both (the question is read first). */
  async function submit(text: string) {
    const scans = attached;
    if (text.trim()) {
      const qlang = await ask(text);
      if (qlang === undefined) return;
      if (qlang !== lang) await setLocale(API_LOCALE[qlang]);
    }
    setAttached([]);
    show(false);
    if (scans.length) await addBooklet(scans);
  }

  function open(sel: Selection) {
    opener.current = document.activeElement as HTMLElement | null;
    setSelection(sel);
  }
  function closeSheet() {
    setSelection(null);
    opener.current?.focus();
  }

  const rowLabel = (r: RowKey) =>
    r === 'recommended'
      ? t('rowRec')
      : r === 'pharmacy'
        ? t('rowPh')
        : r === 'coverage.today'
          ? t('rowToday')
          : t('row27');

  return (
    <div className="cx" data-state={hasCase ? 'case' : 'compose'}>
      <header className="cx-top">
        <p className="cx-brand">
          <Mark />
          {tApp('app.name')}
        </p>
        <p className="cx-refdate">{t('refDate', { date: fmtDate(REFERENCE_DATE, lang) })}</p>
        {onNavigate ? (
          <nav className="cx-views" aria-label={t('otherViews')}>
            <button type="button" className="cx-link" onClick={() => onNavigate('assessment')}>
              {t('formView')}
            </button>
            <button type="button" className="cx-link" onClick={() => onNavigate('sources')}>
              {tApp('nav.sources')}
            </button>
            <button type="button" className="cx-link" onClick={() => onNavigate('about')}>
              {tApp('nav.about')}
            </button>
          </nav>
        ) : null}
        <InstallButton />
        <LanguageSwitcher />
        {hasCase ? (
          <button
            type="button"
            className="cx-btn cx-btn--primary"
            onClick={() => {
              reset();
              setDraft('');
              setAttached([]);
              show(true);
            }}
          >
            {t('newCase')}
          </button>
        ) : null}
      </header>
      {!hasCase ? (
        <div className="cx-compose-grid">
          <section className="cx-compose" aria-labelledby={viewHeadingId('counter')}>
            <h1 id={viewHeadingId('counter')} className="cx-compose-h" tabIndex={-1}>
              <label htmlFor={askId}>{t('askLabel')}</label>
            </h1>
            <form
              className="cx-compose-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(draft);
              }}
            >
              <textarea
                id={askId}
                className="cx-compose-input"
                rows={3}
                value={draft}
                placeholder={t('askPlaceholder')}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Return sends, Shift+Return adds a line; never while an IME is composing (Safari reports the
                  // composition's closing Enter with keyCode 229 and isComposing false).
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  if (canSend) void submit(draft);
                }}
                aria-describedby={`${askId}-hint`}
              />
              <div className="cx-compose-row">
                <p id={`${askId}-hint`} className="cx-hint">
                  {t('askHint')}
                </p>
                {attached.length ? (
                  <p className="cx-attached" role="status">
                    {t('bookletAttached', { count: attached.length })}
                    <button type="button" className="cx-link" onClick={() => setAttached([])}>
                      {t('bookletRemoveScans')}
                    </button>
                  </p>
                ) : null}
                <BookletPick
                  busy={s.busy || s.booklet.reading}
                  label={t('bookletAttach')}
                  onFiles={(files) => setAttached((a) => [...a, ...files])}
                />
                {started ? (
                  <button type="button" className="cx-btn cx-btn--quiet" onClick={() => show(false)}>
                    {t('cancel')}
                  </button>
                ) : null}
                <button type="submit" className="cx-btn cx-btn--primary" disabled={!canSend}>
                  {s.busy ? t('reading') : t('read')}
                </button>
              </div>
            </form>
            {s.error ? <ErrorNote error={s.error} onRetry={retry} /> : null}
            <div className="cx-examples">
              <h2 className="cx-examples-h">{t('examples')}</h2>
              <ul>
                {EXAMPLES.map((ex) => (
                  <li key={ex.text}>
                    <button
                      type="button"
                      className="cx-example"
                      onClick={() => {
                        setDraft(ex.text);
                        void submit(ex.text);
                      }}
                    >
                      <span className="cx-example-lang">{ex.lang.toUpperCase()}</span>
                      <span className="cx-example-text">
                        {ex.spoken ? <span className="cx-example-said">{t('spoken')}</span> : null}
                        {ex.text}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
          <AnswerReel />
        </div>
      ) : (
        <>
          <div className="cx-toolbar">
            <FactBar
              askText={s.askText}
              evidence={s.evidence}
              facts={s.facts}
              vaccines={s.vaccines}
              openField={q?.field ?? null}
              lang={lang}
              meta={meta}
              onSet={setFact}
              onEditQuestion={() => {
                setDraft(s.askText);
                show(true);
              }}
            />
          </div>

          {!s.recognised ? <p className="cx-note">{t('nothingRead')}</p> : null}
          {s.outOfScope.length ? <p className="cx-note">{t('outOfScope', { list: s.outOfScope.join(', ') })}</p> : null}
          {s.error ? <ErrorNote error={s.error} onRetry={retry} /> : null}

          <div className="cx-body">
            <div className="cx-main">
              <ReceiptLine s={s} lang={lang} meta={meta} />
              {s.decision ? (
                <>
                  <AnswerSheet
                    decision={s.decision}
                    lang={lang}
                    canton={s.facts.canton}
                    meta={meta}
                    changed={s.changed}
                    preview={preview}
                    asked={asked}
                    busy={s.busy}
                    onOpen={open}
                  />
                  <div className="cx-ps-open">
                    {/* for the pharmacist: in the screen's language, naming the language the sheet opens in */}
                    <button type="button" className="cx-btn" onClick={() => setSheetOpen(true)}>
                      {tApp('patientSheet.open', { language: tApp(`patientSheet.language.${s.patientLang ?? lang}`) })}
                    </button>
                  </div>
                  <PatientSheet
                    open={sheetOpen}
                    decision={s.decision}
                    facts={s.facts}
                    vaccines={s.vaccines}
                    patientLang={s.patientLang ?? lang}
                    onClose={() => setSheetOpen(false)}
                  />
                  {s.decision.coadministration && s.decision.vaccines.length > 1 ? (
                    <Together
                      verdict={s.decision.coadministration}
                      onOpen={() => open({ vaccine: '', row: 'coadmin' })}
                    />
                  ) : null}
                </>
              ) : null}
              <BookletPanel
                history={s.facts.history}
                booklet={s.booklet}
                lang={lang}
                meta={meta}
                busy={s.busy}
                onFiles={(files) => void addBooklet(files)}
                onDose={(i, keep) => answer(`history[${i}].confirmed`, keep)}
              />
            </div>
            <aside className="cx-rail" aria-label={t('oneQuestion')}>
              <OpenQuestion
                question={q}
                openCount={openCount}
                missing={s.missing}
                previews={s.previews}
                meta={meta}
                busy={s.busy}
                onAnswer={answer}
                onSetFact={setFact}
                onPreview={setPreviewIdx}
              />
              {preview ? (
                <p className="cx-preview-note" aria-live="polite">
                  {t('previewing')}
                </p>
              ) : null}
            </aside>
          </div>
          {s.decision ? (
            <EvidenceSheet decision={s.decision} selection={selection} rowLabel={rowLabel} onClose={closeSheet} />
          ) : null}
        </>
      )}
      <footer className="cx-foot">
        <span>{t('privacy')}</span>
        <span>{t('disclaimer')}</span>
      </footer>
    </div>
  );
}

function ReceiptLine({
  s,
  lang,
  meta,
}: {
  s: ReturnType<typeof useCounter>['s'];
  lang: Lang;
  meta: ReturnType<typeof useMeta>;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const r = s.receipt;
  return (
    <p className="cx-receipt" role="status" aria-live="polite">
      {r && r.field !== '_ask' ? (
        <>
          <span className="cx-receipt-fact">
            {r.field === '_booklet'
              ? t('bookletReceipt', { count: Number(r.to) })
              : t('receipt', {
                  fact: factName(r.field, t),
                  from: factText(r.field.startsWith('history[') ? '_' : r.field, r.from, t, lang, meta),
                  to: factText(r.field.startsWith('history[') ? '_' : r.field, r.to, t, lang, meta),
                })}
          </span>
          <span className="cx-receipt-n" data-zero={r.changed === 0 || undefined}>
            {r.changed
              ? t('receiptChanged', { count: r.changed })
              : r.added
                ? t('receiptNew', { count: r.added })
                : t('receiptSame')}
          </span>
        </>
      ) : null}
    </p>
  );
}

function ErrorNote({ error, onRetry }: { error: { kind: 'down' | 'input'; message: string }; onRetry: () => void }) {
  const { t } = useTranslation(COUNTER_NS);
  return (
    <div className="cx-error" role="alert">
      <p className="cx-error-h">{error.kind === 'down' ? t('apiDown') : t('inputErr')}</p>
      <p>{error.kind === 'down' ? t('apiDownHint') : error.message}</p>
      {error.kind === 'down' ? (
        <button type="button" className="cx-btn" onClick={onRetry}>
          {t('retry')}
        </button>
      ) : null}
    </div>
  );
}

/**
 * "Together?", the person's third question, as its own row under the sheet: same label column, same answer grammar
 * (state field, large word, reason, sources) as the four per-vaccine questions.
 */
function Together({ verdict, onOpen }: { verdict: Verdict; onOpen: () => void }) {
  const { t } = useTranslation(COUNTER_NS);
  const tone = toneOf(verdict.value);
  return (
    <section className="cx-together" aria-labelledby="cx-together-q">
      <div className="cx-label">
        <h3 id="cx-together-q" className="cx-label-q">
          {t('rowTogether')}
        </h3>
        <span className="cx-label-sub">{t('rowTogetherSub')}</span>
      </div>
      <div className="cx-cell" data-tone={tone} data-key="coadministration">
        <button type="button" className="cx-answer" onClick={onOpen} aria-describedby="cx-together-why">
          <Glyph tone={tone} />
          <span className="cx-answer-word">{t(`value.${verdict.value}`, { defaultValue: verdict.value })}</span>
        </button>
        <p id="cx-together-why" className="cx-why">
          {keepPunct(verdict.reason)}
        </p>
        <p className="cx-cites">
          {groupCitations(verdict.citations).map((g) => (
            <button key={g.key} type="button" className="cx-cite" onClick={onOpen}>
              {t(`doc.${g.doc}`, { defaultValue: g.doc })}
              {g.pages ? ` · ${t('page')} ${g.pages}` : ''}
            </button>
          ))}
        </p>
      </div>
    </section>
  );
}
