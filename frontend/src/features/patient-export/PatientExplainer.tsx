import { useId, useRef, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { Button, DemoBadge } from '../../components/ui';
import { formatIsoDate, isIsoDate } from '../../lib/date';
import type { Decision, Verdict } from '../../types/api';

/** Minimal print styles for the printed sheet: system fonts only, nothing loaded from outside. */
const PRINT_CSS = `
  @page { margin: 18mm; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #000; font-size: 12pt;
         line-height: 1.45; margin: 0; }
  h2 { font-size: 18pt; margin: 0 0 6pt; }
  h3 { font-size: 13pt; margin: 14pt 0 4pt; }
  p, li { margin: 0 0 4pt; }
  ul { padding-left: 16pt; margin: 0; }
  svg { display: none; }
  [data-badge] { display: inline-block; border: 1px solid #000; padding: 1pt 4pt; font-weight: 700; }
  [data-muted] { color: #333; }
  article { break-inside: avoid; }
`;

/** Prints only the explainer: a hidden same-origin frame gets a copy of its text, prints, and is removed. */
function printSheet(node: HTMLElement, title: string, lang: string) {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[data-print-hide]').forEach((el) => el.remove());
  copy.querySelectorAll('[data-print-only]').forEach((el) => el.removeAttribute('hidden'));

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

/**
 * Plain-language explainer for the person (#22, part A). Every sentence about the person's situation is a text
 * field of the engine's decision (headline, reasons, question, disclaimer); the frontend only adds headings from
 * the locale files. It decides nothing and adds no rule. "Print" opens the browser dialog, where it can also be
 * saved as PDF. A QR code is not included: it would need a new dependency.
 */
export function PatientExplainer({ decision, demo }: { decision: Decision; demo: boolean }): JSX.Element {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const locale = i18n.language;

  function reasonLine(label: string, verdict: Verdict | undefined) {
    if (!verdict?.reason) return null;
    return (
      <li>
        <span className="font-semibold">{label}:</span> {verdict.reason}
      </li>
    );
  }

  return (
    <section aria-labelledby={headingId} className="border border-line bg-surface">
      <details>
        <summary className="flex cursor-pointer select-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 p-4 hover:bg-primary-soft sm:px-5">
          <h2 id={headingId} className="text-xl font-semibold leading-tight text-ink">
            {t('explainer.title')}
          </h2>
          <span className="text-[15px] text-ink-muted">{t('explainer.summary')}</span>
        </summary>
      <div ref={sheetRef} className="flex flex-col gap-3 border-t border-line p-4 text-ink sm:p-5">
        <h2 data-print-only="" hidden>
          {t('explainer.title')}
        </h2>
        <div data-print-hide="" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[15px] text-ink-muted">
            {isIsoDate(decision.today) && t('explainer.asOf', { date: formatIsoDate(decision.today, locale, 'long') })}
          </p>
          <Button
            variant="secondary"
            icon={<Printer aria-hidden="true" className="size-5 shrink-0" />}
            onClick={() => {
              if (sheetRef.current) printSheet(sheetRef.current, t('explainer.printTitle'), locale);
            }}
          >
            {t('explainer.print')}
          </Button>
        </div>

        {demo && (
          <div className="flex flex-wrap items-center gap-2">
            <span data-badge="">
              <DemoBadge label={t('results.demoBadge')} />
            </span>
            <p className="font-semibold">{t('explainer.demoNotice')}</p>
          </div>
        )}

        <p data-muted="" data-print-only="" hidden>
          {t('explainer.note')}
        </p>
        {isIsoDate(decision.today) && (
          <p data-muted="" data-print-only="" hidden>
            {t('explainer.asOf', { date: formatIsoDate(decision.today, locale, 'long') })}
          </p>
        )}

        {decision.headline && <p className="text-lg font-semibold leading-snug">{decision.headline}</p>}

        {decision.vaccines.map((v) => (
          <article key={v.vaccine} className="border-t border-line pt-3">
            <h3 className="text-lg font-semibold leading-tight">
              {v.label ?? t(`vaccines.${v.vaccine}`, { defaultValue: v.vaccine })}
              <span className="font-normal text-ink-muted">
                {' – '}
                {t(`status.${v.status}`, { defaultValue: v.status })}
              </span>
            </h3>
            <ul className="mt-2 flex flex-col gap-1.5">
              {reasonLine(t('explainer.recommendation'), v.recommended)}
              {reasonLine(t('explainer.pharmacy'), v.pharmacy)}
              {reasonLine(t('explainer.costsToday'), v.coverage.today)}
              {reasonLine(t('explainer.costs2027'), v.coverage.from_2027_01_01)}
              {v.next_due && isIsoDate(v.next_due) && (
                <li className="font-semibold">{t('explainer.nextDose', { date: formatIsoDate(v.next_due, locale, 'long') })}</li>
              )}
            </ul>
          </article>
        ))}

        {decision.question?.text && (
          <div className="border-t border-line pt-3">
            <h3 className="text-lg font-semibold leading-tight">{t('explainer.openQuestion')}</h3>
            <p className="mt-1">{decision.question.text}</p>
          </div>
        )}

        {decision.disclaimer && (
          <p data-muted="" className="border-t border-line pt-3 text-[15px] leading-snug text-ink-muted">
            {decision.disclaimer}
          </p>
        )}
      </div>
      </details>
    </section>
  );
}
