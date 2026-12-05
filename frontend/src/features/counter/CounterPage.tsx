import { IncomingCallsPanel } from '../calls/IncomingCallsPanel';
import { counterFactsOfCall, formatCallTime } from '../calls/callBridge';
import { useOnCallOpened, useOpenCallGuard } from '../voice-agent/VoiceDeskProvider';
import { viewHeadingId } from '../../app/views';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Citation, Verdict } from '../../types/api';
import { currentLocale, LOCALE_TO_API, setLocale, type Locale } from '../../i18n';
import { READER_CONTEXT, REFERENCE_DATE } from '../../lib/config';
import { AnswerSheet, type Selection } from './AnswerSheet';
import { PatientSheet } from './PatientSheet';
import { EvidenceSheet } from './EvidenceSheet';
import { FactBar } from './FactBar';
import { OpenQuestion } from './OpenQuestion';
import { Glyph } from './Glyph';
import { AnswerReel } from './AnswerReel';
import { BookletPanel, BookletPick, BookletStatus } from './BookletPanel';
import { BookletCheck } from './BookletCheck';
import { CounterLensProvider, CounterLensViewer } from '../evidence-lens/counter/CounterLens';
import { factName, factText, fmtDate, type Lang, keepPunct } from './format';
import {
  earliestDose,
  earliestStatedDose,
  groupCitations,
  lastDoseVaccine,
  ROWS,
  showYearOnly,
  toneOf,
  uniqueCites,
  verdictOf,
  type OutOfScope,
  type RowKey,
} from './model';
import { COUNTER_NS, EXAMPLES } from './strings';
import { useCounter, type CallOrigin } from './useCounter';
import { useMeta } from './useMeta';
import '@fontsource-variable/archivo/wdth.css';
import './counter.css';

const API_LOCALE: Record<Lang, Locale> = {
  de: 'de-CH',
  fr: 'fr-CH',
  en: 'en-CH',
};

/**
 * The Impfberatung view, where the app opens: first the booklet photos (read at once, see READER_CONTEXT) or "no
 * booklet", then what the person asks. The engine reads the question, the booklet entries the reader is not sure of
 * are asked first, and the screen answers the case's own questions per vaccine (recommended, here at the pharmacy,
 * paid today, paid from 2027) with the one missing fact that can still change them. Every value and citation comes
 * from the engine.
 */
export function CounterPage() {
  const { t, i18n } = useTranslation(COUNTER_NS);
  const { t: tApp } = useTranslation();
  const lang = LOCALE_TO_API[currentLocale()] as Lang;
  const meta = useMeta();
  const {
    s,
    ask,
    setFact,
    answer,
    reset,
    retry,
    addBooklet,
    resolveCheck,
    dropDose,
    countCrossed,
    openCall,
    assignUnread,
    dismissUnread,
    addDose,
    editDose,
  } = useCounter(lang);
  const [composing, setComposing] = useState(true);
  const [draft, setDraft] = useState('');
  /** The pharmacist said there is no booklet: the booklet step folds to one line and the question takes focus. */
  const [noBookletChosen, setNoBookletChosen] = useState(false);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const askId = useId();
  const stepBookletId = useId();
  const draftRef = useRef<HTMLTextAreaElement>(null);
  void i18n.language; // re-render on language change

  /** A case opened from a phone call: the pharmacist chose to go on without the booklet for now. */
  const [callBookletSkipped, setCallBookletSkipped] = useState(false);
  const started = !!s.askText || s.booklet.pages > 0 || s.booklet.reading || !!s.call;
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

  const hasScans = s.booklet.pages > 0 || s.booklet.reading;
  // the scans open in the evidence lens of the booklet step; the view closes when the case's scans change
  const [photosOpenFor, setPhotosOpenFor] = useState<unknown>(null);
  const photosOpen = photosOpenFor !== null && photosOpenFor === s.booklet.images && s.booklet.images.length > 0;
  const canSend = (draft.trim() !== '' || hasScans) && !s.busy;
  const booklet = s.facts.history.filter((h) => h.source === 'booklet').length;
  const reading = s.booklet.reading;
  const unreadN = s.booklet.unread.length;
  /**
   * The earliest day a booklet dose can have: the engine refuses one dated before birth, so no date field offers one.
   * The last-dose question takes a stated date from 1 January of that year (earliestStatedDose), as the engine does.
   */
  const minDose = earliestDose(s.facts, REFERENCE_DATE);
  /** A dose the engine refused (its date), named in the pharmacist's language above the engine's own message. */
  const refusedDose = (() => {
    const m = /^patient\.history\[(\d+)\]\.date$/.exec(s.error?.field ?? '');
    const d = m ? s.facts.history[Number(m[1])] : undefined;
    return d ? t('inputErrDose', { vaccine: meta?.vaccineLabel(d.vaccine, lang) ?? d.vaccine, date: fmtDate(d.date, lang) }) : null;
  })();
  /** No decision, and the engine said why in its own words (a vaccine out of scope, nothing to assess). */
  const engineAnswer = hasCase && !s.decision && !s.busy && (!s.missing.length || s.outside) && !s.error ? s.answer : null;
  const scopeOnly = !s.vaccines.length && s.outOfScope.length > 0;

  /** The last question sent (typed or an example): a retry after a failed first read sends it again. */
  const lastText = useRef('');
  /** Starts the case from the typed question, the booklet read so far, or both; a read still running joins the case. */
  async function submit(text: string) {
    if (text.trim()) {
      lastText.current = text;
      const qlang = await ask(text);
      if (qlang === undefined) return;
      if (qlang !== lang) await setLocale(API_LOCALE[qlang]);
    }
    show(false);
  }

  function newCase() {
    reset();
    setDraft('');
    setNoBookletChosen(false);
    setCallBookletSkipped(false);
    show(true);
  }

  // "Open" on a callback queue (here, on the Voice agent view or the form): the call becomes the counter's case. Its
  // facts go to /api/decide like typed ones; the answers come from that run, never from what the call had shown.
  // The facts of the call opened last, as opened: a case still equal to them holds nothing an opened call would lose.
  const callSnapshot = useRef<string | null>(null);
  useOpenCallGuard(() => {
    if (draft.trim() || s.askText || s.booklet.pages > 0 || s.booklet.reading) return true;
    return !!s.call && JSON.stringify([s.facts, s.vaccines]) !== callSnapshot.current;
  });
  useOnCallOpened((entry) => {
    const { facts, vaccines } = counterFactsOfCall(entry);
    callSnapshot.current = JSON.stringify([facts, vaccines]);
    setDraft('');
    setNoBookletChosen(false);
    setCallBookletSkipped(false);
    setPreviewIdx(null);
    setSelection(null);
    openCall(
      {
        id: entry.id,
        receivedAt: entry.received_at,
        language: entry.language,
        complete: entry.complete,
        openQuestion: entry.open_question?.text || null,
      },
      facts,
      vaccines,
    );
    show(false);
  });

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

  const view = (
    <div className="cx" data-state={hasCase ? 'case' : 'compose'}>
      <div className="cx-casebar">
        <p className="cx-refdate">{t('refDate', { date: fmtDate(REFERENCE_DATE, lang) })}</p>
        {hasCase ? (
          <button type="button" className="cx-btn cx-btn--primary" onClick={newCase}>
            {t('newCase')}
          </button>
        ) : null}
      </div>
      {/* says which phone call was just opened; present from the start so screen readers announce the change */}
      <p className="cx-visually-hidden" aria-live="polite">
        {s.call ? t('fromCall', { time: formatCallTime(s.call.receivedAt, API_LOCALE[lang]) }) : ''}
      </p>
      {/* the callback queue of the voice agent; hidden when the voice loop is not running */}
      <IncomingCallsPanel />
      {!hasCase ? (
        <div className="cx-compose-grid">
          <section className="cx-compose" aria-labelledby={viewHeadingId('counter')}>
            <h1 id={viewHeadingId('counter')} className="cx-visually-hidden" tabIndex={-1}>
              {t('title')}
            </h1>
            <section className="cx-step" aria-labelledby={stepBookletId}>
              <h2 id={stepBookletId} className="cx-step-h">
                <span className="cx-step-n" aria-hidden="true">
                  1
                </span>
                {t('bookletHeading')}
              </h2>
              {noBookletChosen && !hasScans ? (
                <p className="cx-step-line">
                  {t('bookletNoneChosen')}{' '}
                  <button type="button" className="cx-link" onClick={() => setNoBookletChosen(false)}>
                    {t('bookletUndoNone')}
                  </button>
                </p>
              ) : (
                <>
                  {!hasScans ? <p className="cx-step-hint">{t('bookletStep', READER_CONTEXT)}</p> : null}
                  <BookletStatus booklet={s.booklet} counted={booklet} />
                  <div className="cx-inline">
                    <BookletPick
                      busy={s.booklet.reading}
                      primary={!hasScans}
                      label={hasScans ? t('bookletAddMore') : t('bookletChoose')}
                      onFiles={(files) => void addBooklet(files)}
                    />
                    {s.booklet.images.length && !s.booklet.reading ? (
                      <button
                        type="button"
                        className="cx-link"
                        aria-expanded={photosOpen}
                        onClick={() => setPhotosOpenFor(photosOpen ? null : s.booklet.images)}
                      >
                        {t('bookletView')}
                      </button>
                    ) : null}
                    {hasScans ? (
                      <button type="button" className="cx-link" onClick={newCase}>
                        {t('bookletDiscard')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="cx-btn cx-btn--quiet"
                        onClick={() => {
                          setNoBookletChosen(true);
                          draftRef.current?.focus();
                        }}
                      >
                        {t('bookletNone')}
                      </button>
                    )}
                  </div>
                  {photosOpen ? (
                    <CounterLensViewer
                      target={{ key: 'photos', page: s.booklet.images[0]!.page, crop: null, label: t('bookletHeading') }}
                      pagesOnly
                      onClose={() => setPhotosOpenFor(null)}
                      scrollIntoView
                    />
                  ) : null}
                </>
              )}
            </section>
            <section className="cx-step cx-step--ask">
              <h2 className="cx-step-h cx-compose-h">
                <span className="cx-step-n" aria-hidden="true">
                  2
                </span>
                <label htmlFor={askId}>{t('askLabel')}</label>
              </h2>
              <form
                className="cx-compose-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit(draft);
                }}
              >
                <textarea
                  ref={draftRef}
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
            </section>
            {/* a first question that failed has no case yet: retry sends it again the way "Beurteilen" does */}
            {s.error ? (
              <ErrorNote error={s.error} onRetry={s.askText ? retry : () => void submit(lastText.current)} />
            ) : null}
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
              vaccinesNote={scopeOnly && !s.decision ? t('oosChip', { list: wordsOf(s.outOfScope) }) : null}
              onEditQuestion={() => {
                setDraft(s.askText);
                show(true);
              }}
            />
          </div>

          {s.call ? (
            <FromCall
              call={s.call}
              lang={lang}
              showBooklet={!hasScans}
              skipped={callBookletSkipped}
              busy={s.booklet.reading}
              onFiles={(files) => void addBooklet(files)}
              onSkip={() => setCallBookletSkipped(true)}
              onUndoSkip={() => setCallBookletSkipped(false)}
            />
          ) : null}
          {!s.recognised ? <p className="cx-note">{t('nothingRead')}</p> : null}
          {/* beside a verdict the engine lines say where to look; this list stands in for an older engine */}
          {s.outOfScope.length && !engineAnswer && !(s.decision && s.notes.length) ? (
            <p className="cx-note" role="status">
              {t('outOfScope', {
                list: s.outOfScope
                  .map((o) => {
                    const where = o.pointer ?? (o.citations?.length ? o.citations.map((c) => citeText(c, t)).join('; ') : '');
                    return where ? `${o.words} (${where})` : o.words;
                  })
                  .join('; '),
              })}
            </p>
          ) : null}
          {s.error ? <ErrorNote error={s.error} onRetry={retry} lead={refusedDose} /> : null}

          {/* above the question and the answers at every width: on a phone the question comes first */}
          {reading ? (
            <p className="cx-readbanner" role="status">
              <span className="cx-readbanner-dot" aria-hidden="true" />
              {t('readingBanner', {
                page: Math.min((s.booklet.progress?.done ?? 0) + 1, s.booklet.progress?.total ?? 1),
                total: s.booklet.progress?.total ?? 1,
              })}
            </p>
          ) : null}

          <div className="cx-body">
            <div className="cx-main">
              <ReceiptLine s={s} lang={lang} meta={meta} />
              {s.booklet.toCheck.length ? (
                <p className="cx-provisional" role="status">
                  {t('provisional', { count: s.booklet.toCheck.length })}
                </p>
              ) : null}
              {unreadN ? (
                <p className="cx-provisional" role="status">
                  {t('provisionalUnread', { count: unreadN })}
                </p>
              ) : null}
              {engineAnswer ? <EngineAnswer text={engineAnswer} outOfScope={s.outOfScope} /> : null}
              {s.decision ? (
                <div className="cx-sheetwrap" data-reading={reading || undefined} aria-busy={reading || undefined}>
                  {s.notes.length ? (
                    <section className="cx-ask-notes" aria-label={t('askNotes')}>
                      <p className="cx-ask-notes-h">{t('askNotes')}</p>
                      <ul>
                        {s.notes.map((l) => (
                          <li key={l}>{l}</li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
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
                    shown={(d, l) =>
                      showYearOnly(d, s.booklet.years, (year) =>
                        i18n.t('yearOnlyDate', { ns: COUNTER_NS, lng: `${l}-CH`, year }),
                      )
                    }
                    onClose={() => setSheetOpen(false)}
                  />
                  {s.decision.coadministration && s.decision.vaccines.length > 1 ? (
                    <Together
                      verdict={s.decision.coadministration}
                      onOpen={() => open({ vaccine: '', row: 'coadmin' })}
                    />
                  ) : null}
                </div>
              ) : null}
              <BookletPanel
                history={s.facts.history}
                booklet={s.booklet}
                lang={lang}
                meta={meta}
                busy={s.busy}
                onFiles={(files) => void addBooklet(files)}
                onDose={(i, keep) => answer(`history[${i}].confirmed`, keep)}
                onDrop={dropDose}
                onAssign={assignUnread}
                onDismiss={dismissUnread}
                onAdd={addDose}
                onEdit={editDose}
                minDate={minDose}
                onCount={countCrossed}
              />
            </div>
            <aside className="cx-rail" aria-label={t('oneQuestion')}>
              {s.booklet.toCheck.length ? (
                <BookletCheck
                  entries={s.booklet.toCheck}
                  images={s.booklet.pageUrls}
                  lang={lang}
                  meta={meta}
                  busy={s.busy}
                  minDate={minDose}
                  onResolve={resolveCheck}
                />
              ) : (
              <OpenQuestion
                question={q}
                decided={!!s.decision}
                scopeOnly={scopeOnly}
                answered={!!engineAnswer}
                unread={unreadN}
                reading={reading}
                openCount={openCount}
                missing={s.missing}
                previews={s.previews}
                meta={meta}
                busy={s.busy}
                minDate={earliestStatedDose(s.facts, REFERENCE_DATE)}
                lang={lang}
                onAnswer={answer}
                onSetFact={setFact}
                onPreview={setPreviewIdx}
              />
              )}
              {/* The hint keeps its room while the options are on screen: if it took room only on hover, it would push
                  the page under a resting pointer, which then leaves the option and the hint goes away again */}
              {(s.previews?.length ?? 0) > 0 && s.booklet.toCheck.length === 0 ? (
                <p className="cx-preview-note" aria-live="polite">
                  {preview ? t('previewing') : null}
                </p>
              ) : null}
            </aside>
          </div>
          {s.decision ? (
            <EvidenceSheet decision={s.decision} selection={selection} rowLabel={rowLabel} onClose={closeSheet} />
          ) : null}
        </>
      )}
    </div>
  );
  // the evidence lens of this case: the scans as read, in memory only (see CounterLens.tsx)
  return <CounterLensProvider images={s.booklet.images}>{view}</CounterLensProvider>;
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
              : r.field === '_check' || r.field === '_drop' || r.field === '_add' || r.field === '_edit'
                ? t(
                    r.field === '_drop'
                      ? 'doseDropped'
                      : r.field === '_add'
                        ? 'doseAdded'
                        : r.field === '_edit'
                          ? 'doseEdited'
                          : r.to
                            ? 'checkKept'
                            : 'checkStruck',
                    {
                      vaccine: meta?.vaccineLabel(String(r.from), lang) ?? String(r.from),
                      // a year written alone is named as that year, never as the day it is sent with
                      date: /^\d{4}$/.test(String(r.to ?? ''))
                        ? t('yearOnlyDate', { year: String(r.to) })
                        : r.to
                          ? fmtDate(String(r.to), lang)
                          : '',
                    },
                  )
                : lastDoseVaccine(r.field)
                  ? t(r.to === 'unknown' ? 'lastDoseUnknown' : 'lastDoseReceipt', {
                      vaccine: meta?.vaccineLabel(lastDoseVaccine(r.field)!, lang) ?? lastDoseVaccine(r.field),
                      date: fmtDate(String(r.to), lang),
                    })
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

/**
 * The case came from a phone call: when, in which language, how the call ended, and the booklet step the call could
 * not have (optional: add photos, or go on without them). The heading is announced when a call is opened.
 */
function FromCall({
  call,
  lang,
  showBooklet,
  skipped,
  busy,
  onFiles,
  onSkip,
  onUndoSkip,
}: {
  call: CallOrigin;
  lang: Lang;
  showBooklet: boolean;
  skipped: boolean;
  busy: boolean;
  onFiles: (files: File[]) => void;
  onSkip: () => void;
  onUndoSkip: () => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const { t: tApp } = useTranslation();
  const headingId = useId();
  const time = formatCallTime(call.receivedAt, API_LOCALE[lang]);
  return (
    <section className="cx-fromcall" aria-labelledby={headingId} data-call={call.id}>
      <h2 id={headingId} className="cx-fromcall-h">
        {t('fromCall', { time })}
      </h2>
      <p className="cx-fromcall-line">
        {t('fromCallLang', { language: tApp(`patientSheet.language.${call.language}`) })}
      </p>
      <p className="cx-fromcall-line">
        {call.complete
          ? t('fromCallComplete')
          : call.openQuestion
            ? t('fromCallOpen', { question: call.openQuestion })
            : t('fromCallEnded')}
      </p>
      {showBooklet ? (
        skipped ? (
          <p className="cx-fromcall-line">
            {t('fromCallSkipped')}{' '}
            <button type="button" className="cx-link" onClick={onUndoSkip}>
              {t('bookletUndoNone')}
            </button>
          </p>
        ) : (
          <>
            <p className="cx-fromcall-line">{t('fromCallBooklet')}</p>
            <div className="cx-inline">
              <BookletPick busy={busy} label={t('bookletChoose')} onFiles={onFiles} />
              <button type="button" className="cx-btn cx-btn--quiet" onClick={onSkip}>
                {t('fromCallSkip')}
              </button>
            </div>
          </>
        )
      ) : null}
    </section>
  );
}

/** A source passage as the pharmacist looks it up: "Impfplan, Kapitel 1.4 b, S. 14". */
function citeText(c: Citation, t: (k: string, o?: Record<string, unknown>) => string): string {
  const doc = t(`doc.${c.doc_id}`, { defaultValue: c.title });
  return [doc, c.section ? t('chapter', { section: c.section }) : '', c.page != null ? `${t('page')} ${c.page}` : '']
    .filter(Boolean)
    .join(', ');
}

const wordsOf = (items: OutOfScope[]) => [...new Set(items.map((o) => o.words))].join(', ');

/**
 * The engine's own answer when it gives no decision, mostly a vaccine this tool does not assess: it names the vaccine
 * and, where the engine knows one, where to check. Never "everything is known": nothing here was assessed.
 */
function EngineAnswer({ text, outOfScope }: { text: string; outOfScope: OutOfScope[] }) {
  const { t } = useTranslation(COUNTER_NS);
  const id = useId();
  // a pointer the answer does not already carry is added under it; with none at all, the general places to check
  const extra = outOfScope.filter((o) => o.pointer && !text.includes(o.pointer)).map((o) => `${o.words}: ${o.pointer}`);
  const pointed = outOfScope.some((o) => o.pointer || o.citations?.length);
  const cites = uniqueCites(outOfScope.flatMap((o) => o.citations ?? []));
  return (
    <section className="cx-engine-answer" aria-labelledby={id} role="status">
      <h2 id={id} className="cx-engine-answer-h">
        {outOfScope.length ? t('oosHeading', { list: wordsOf(outOfScope) }) : t('noDecisionHeading')}
      </h2>
      {text.split('\n').filter((l) => l.trim()).map((l, i) => (
        <p key={i} className="cx-engine-answer-text">
          {keepPunct(l)}
        </p>
      ))}
      {extra.map((l) => (
        <p key={l} className="cx-engine-answer-text">
          {keepPunct(l)}
        </p>
      ))}
      {cites.length ? (
        <p className="cx-cites">
          {cites.map((c, i) =>
            c.url ? (
              <a key={i} className="cx-cite" href={c.url} target="_blank" rel="noopener noreferrer">
                {citeText(c, t)}
              </a>
            ) : (
              <span key={i} className="cx-cite">
                {citeText(c, t)}
              </span>
            ),
          )}
        </p>
      ) : null}
      {outOfScope.length && !pointed ? <p className="cx-engine-answer-where">{t('oosWhere')}</p> : null}
    </section>
  );
}

function ErrorNote({
  error,
  onRetry,
  lead = null,
}: {
  error: { kind: 'down' | 'input'; message: string };
  onRetry: () => void;
  /** The refused entry in the pharmacist's language, when the engine names one. */
  lead?: string | null;
}) {
  const { t } = useTranslation(COUNTER_NS);
  return (
    <div className="cx-error" role="alert">
      <p className="cx-error-h">{error.kind === 'down' ? t('apiDown') : t('inputErr')}</p>
      {error.kind === 'input' && lead ? <p className="cx-error-lead">{lead}</p> : null}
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
