import { useId, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, Printer, QrCode, UserRound } from 'lucide-react';
import { Alert, Button, DemoBadge } from '../../components/ui';
import { currentLocale, isLocale, type Locale } from '../../i18n';
import { formatIsoDate, isIsoDate } from '../../lib/date';
import type { AssessmentResult } from '../results/types';
import { buildExplanation, COVERAGE_2027_DATE, renderText, type ExplanationText } from './explanationModel';
import { PatientLanguagePicker } from './PatientLanguagePicker';

/** Minimal print styles for the printed sheet: system fonts only, nothing loaded from outside. */
const PRINT_CSS = `
  @page { margin: 18mm; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #000; font-size: 13pt;
         line-height: 1.45; margin: 0; }
  h3 { font-size: 18pt; margin: 0 0 6pt; }
  h4 { font-size: 14pt; margin: 14pt 0 4pt; }
  h5 { font-size: 12pt; margin: 8pt 0 2pt; }
  p, li, dd { margin: 0 0 4pt; }
  dt { font-weight: 700; margin-top: 6pt; }
  dd { margin-left: 0; }
  ul { padding-left: 16pt; margin: 0; }
  svg { display: none; }
  [data-badge] { display: inline-block; border: 1px solid #000; padding: 1pt 4pt; font-weight: 700; }
  [data-muted] { color: #333; }
  article { break-inside: avoid; }
`;

/** Prints only the sheet: a hidden same-origin frame gets a copy of its text, prints, and is removed. */
function printSheet(node: HTMLElement, title: string, lang: string) {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[data-print-hide]').forEach((el) => el.remove());

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(frame);

  const remove = () => frame.remove();
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) throw new Error('no frame document');
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>');
    doc.close();
    doc.documentElement.lang = lang;
    doc.title = title;
    const style = doc.createElement('style');
    style.textContent = PRINT_CSS;
    doc.head.appendChild(style);
    doc.body.appendChild(doc.importNode(copy, true));
    win.addEventListener('afterprint', remove, { once: true });
    window.setTimeout(remove, 60_000);
    win.focus();
    win.print();
  } catch {
    remove();
    window.print();
  }
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-semibold">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

/**
 * Information for the patient (STEP 3 §13, part A). A separate panel the pharmacist opens with a toggle; the
 * professional view stays as it is. Every sentence is a fixed, reviewed template chosen by one engine value
 * (explanationModel.ts); engine free text and product names never appear. The patient language is picked here,
 * independently of the interface language, and changes only the wording: values, dates and evidence stay the same.
 *
 * Unavailable while there is no result or the result is stale (the inputs changed after the last assessment).
 * "PDF exportieren" and "QR-Code anzeigen" are reserved for STEP 4 and shown disabled. "Drucken" prints exactly
 * the structured sheet shown on screen.
 */
export function PatientExplainer({
  result,
  stale,
  demo,
}: {
  result: AssessmentResult | null;
  stale: boolean;
  demo: boolean;
}): JSX.Element {
  const { t, i18n } = useTranslation();
  const ids = { heading: useId(), panel: useId(), note: useId(), pending: useId() };
  const sheetRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [patientLocale, setPatientLocale] = useState<Locale>(() =>
    isLocale(i18n.language) ? i18n.language : currentLocale(),
  );

  const explanation = useMemo(() => (result ? buildExplanation(result) : null), [result]);
  const pt = useMemo(() => i18n.getFixedT(patientLocale), [i18n, patientLocale]);
  const available = explanation !== null && !stale;
  const showSheet = open && available;

  const say = (text: ExplanationText) => renderText(pt, text, patientLocale);
  const date = (iso: string) => formatIsoDate(iso, patientLocale, 'long');
  const vaccineName = (id: string) => pt(`vaccines.${id}`, { defaultValue: id });

  return (
    <section aria-labelledby={ids.heading} className="rounded-md border border-line bg-surface p-4 shadow-sm sm:p-5">
      <div className="flex flex-col gap-3 text-ink">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id={ids.heading} className="text-xl font-semibold leading-tight">
              {t('patientInfo.title')}
            </h2>
            <p className="mt-1 text-[15px] leading-snug text-ink-muted">{t('patientInfo.intro')}</p>
          </div>
          <Button
            variant={showSheet ? 'secondary' : 'primary'}
            icon={<UserRound aria-hidden="true" className="size-5 shrink-0" />}
            aria-expanded={showSheet}
            aria-controls={ids.panel}
            aria-describedby={available ? undefined : ids.note}
            disabled={!available}
            onClick={() => setOpen((o) => !o)}
          >
            {showSheet ? t('patientInfo.back') : t('patientInfo.show')}
          </Button>
        </div>

        {stale && explanation !== null ? (
          <div id={ids.note}>
            <Alert tone="warning">{t('patientInfo.staleNote')}</Alert>
          </div>
        ) : explanation === null ? (
          <p id={ids.note} className="text-[15px] leading-snug text-ink-muted">
            {t('patientInfo.noResult')}
          </p>
        ) : null}

        <div id={ids.panel} hidden={!showSheet}>
          {showSheet && explanation && (
            <div className="flex flex-col gap-4 rounded-md border-2 border-primary bg-page p-4 sm:p-5">
              <PatientLanguagePicker value={patientLocale} onChange={setPatientLocale} />
              <p className="text-[15px] leading-snug text-ink-muted">{t('patientInfo.templateNote')}</p>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  icon={<Printer aria-hidden="true" className="size-5 shrink-0" />}
                  onClick={() => {
                    if (sheetRef.current) printSheet(sheetRef.current, pt('patientInfo.printTitle'), patientLocale);
                  }}
                >
                  {t('patientInfo.print')}
                </Button>
                <Button
                  variant="secondary"
                  disabled
                  aria-describedby={ids.pending}
                  icon={<FileDown aria-hidden="true" className="size-5 shrink-0" />}
                >
                  {t('patientInfo.export.pdf')}
                </Button>
                <Button
                  variant="secondary"
                  disabled
                  aria-describedby={ids.pending}
                  icon={<QrCode aria-hidden="true" className="size-5 shrink-0" />}
                >
                  {t('patientInfo.export.qr')}
                </Button>
              </div>
              <p id={ids.pending} className="-mt-2 text-[15px] leading-snug text-ink-muted">
                {t('patientInfo.export.pending')}
              </p>

              <div
                ref={sheetRef}
                lang={patientLocale}
                data-testid="patient-sheet"
                className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4 text-lg leading-relaxed sm:p-6"
              >
                <h3 className="text-2xl font-semibold leading-tight">{pt('patientInfo.title')}</h3>

                {demo && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span data-badge="">
                      <DemoBadge label={pt('results.demoBadge')} />
                    </span>
                    <p className="font-semibold">{pt('patientInfo.demoNotice')}</p>
                  </div>
                )}

                {isIsoDate(explanation.assessmentDate) && (
                  <p data-muted="" className="text-ink-muted">
                    {pt('patientInfo.asOf', { date: date(explanation.assessmentDate) })}
                  </p>
                )}

                {explanation.partial && (
                  <p className="rounded-sm border-l-4 border-warning bg-warning-soft px-3 py-2 font-semibold">
                    {pt('patientInfo.partialNote')}
                  </p>
                )}

                {explanation.vaccines.map((v) => (
                  <article key={v.vaccineId} className="border-t border-line pt-4">
                    <h4 className="text-xl font-semibold leading-tight">{vaccineName(v.vaccineId)}</h4>
                    <dl className="mt-2 flex flex-col gap-2">
                      <Row label={pt('patientInfo.label.status')}>{say(v.status)}</Row>
                      {v.recommendation && (
                        <Row label={pt('patientInfo.label.recommendation')}>{say(v.recommendation)}</Row>
                      )}
                      {v.pharmacy && <Row label={pt('patientInfo.label.pharmacy')}>{say(v.pharmacy)}</Row>}
                      {(v.requirements.length > 0 || v.historyNeedsClarification) && (
                        <Row label={pt('patientInfo.label.important')}>
                          <ul className="flex list-disc flex-col gap-1 pl-5 font-semibold">
                            {v.requirements.map((r) => (
                              <li key={r.key}>{say(r)}</li>
                            ))}
                            {v.historyNeedsClarification && <li>{pt('patientInfo.history.clarify')}</li>}
                          </ul>
                        </Row>
                      )}
                      <Row
                        label={
                          isIsoDate(explanation.assessmentDate)
                            ? pt('patientInfo.label.costsToday', { date: date(explanation.assessmentDate) })
                            : pt('patientInfo.label.costsTodayNoDate')
                        }
                      >
                        {say(v.coverage.today)}
                      </Row>
                      <Row label={pt('patientInfo.label.costs2027', { date: date(COVERAGE_2027_DATE) })}>
                        {say(v.coverage.from2027)}
                      </Row>
                    </dl>
                    <p data-muted="" className="mt-2 text-base text-ink-muted">
                      {say(v.coverage.condition)}
                    </p>
                    {v.nextDue && <p className="mt-2 font-semibold">{say(v.nextDue)}</p>}
                    {v.nextSteps.length > 0 && (
                      <>
                        <h5 className="mt-3 font-semibold">{pt('patientInfo.label.nextSteps')}</h5>
                        <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
                          {v.nextSteps.map((s) => (
                            <li key={s.key}>{say(s)}</li>
                          ))}
                        </ul>
                      </>
                    )}
                  </article>
                ))}

                {explanation.notEvaluated.length > 0 && (
                  <div className="border-t border-line pt-4">
                    <h4 className="text-xl font-semibold leading-tight">{pt('patientInfo.notEvaluated')}</h4>
                    <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
                      {explanation.notEvaluated.map((id) => (
                        <li key={id}>{vaccineName(id)}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-col gap-1 border-t border-line pt-4">
                  {explanation.closing.map((c) => (
                    <p key={c.key}>{say(c)}</p>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
