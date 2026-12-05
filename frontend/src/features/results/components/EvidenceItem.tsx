import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { StatusBadge, VisuallyHidden } from '../../../components/ui';
import { formatIsoDate } from '../../../lib/date';
import type { EvidenceRef } from '../types';
import { QUALITY_TONE, excerptLabelKey, hasExcerpt, safeHttpsUrl } from './evidenceFormat';
import { TechnicalReference } from './TechnicalReference';

export interface EvidenceItemProps {
  evidence: EvidenceRef;
  /** Hide the "supports" line when the surrounding panel already names the conclusion. */
  showSupports?: boolean;
  /** Heading level of the document title inside the list. */
  headingLevel?: 3 | 4 | 5;
}

/**
 * One reference as the assessment service supplied it. The passage is shown verbatim (never translated or
 * rewritten), labelled as an original source text, a dataset extract or a rule text. Details the service did not
 * supply read "not supplied"; nothing is filled in. The rule id it supports comes last, as a folded technical
 * reference. When the engine sent the same passage from the edition in the answer's language (the French plan in a
 * French answer), that edition is shown, with its title, version, page and link, and the original stays one click away.
 */
export function EvidenceItem({ evidence, showSupports = true, headingLevel = 3 }: EvidenceItemProps): JSX.Element {
  const { t, i18n } = useTranslation();
  const notSupplied = t('evidence.notSupplied');
  const date = (value: string | null) => (value ? formatIsoDate(value, i18n.language) : null);
  const local = evidence.local ?? null;
  const title = local?.document_title ?? evidence.document_title;
  const publisher = local?.publisher ?? evidence.publisher;
  const version = local ? local.version : evidence.version;
  const page = local ? local.page_number : evidence.page_number;
  const url = safeHttpsUrl(local ? local.source_url : evidence.source_url);
  const originalUrl = safeHttpsUrl(evidence.source_url);
  const Heading = headingLevel === 3 ? 'h3' : headingLevel === 4 ? 'h4' : 'h5';

  const details: { key: string; label: string; value: string | null }[] = [
    { key: 'page', label: t('evidence.field.page'), value: page !== null ? String(page) : null },
    { key: 'section', label: t('evidence.field.section'), value: evidence.section_reference },
    { key: 'table', label: t('evidence.field.table'), value: evidence.table_reference },
    { key: 'row', label: t('evidence.field.rowKey'), value: evidence.row_key },
  ];

  const versionLine = [
    version ? `${t('evidence.field.version')}: ${version}` : null,
    evidence.publication_date ? `${t('evidence.field.publicationDate')}: ${date(evidence.publication_date)}` : null,
    evidence.effective_date ? `${t('evidence.field.effectiveDate')}: ${date(evidence.effective_date)}` : null,
  ].filter((v): v is string => v !== null);

  return (
    <article className="rounded-sm border border-line bg-surface p-3" aria-label={`${evidence.source_id}: ${title}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Heading className="font-semibold leading-snug text-ink">
            <span className="mr-2 inline-block rounded-sm border border-line-strong px-1.5 font-mono text-[14px] leading-6 text-ink">
              {evidence.source_id}
            </span>
            {title}
          </Heading>
          <p className="mt-0.5 text-[15px] leading-snug text-ink-muted">
            {`${t('evidence.field.publisher')}: ${publisher ?? notSupplied}`}
          </p>
          <p className="text-[15px] leading-snug text-ink-muted">
            {versionLine.length > 0 ? versionLine.join(' · ') : `${t('evidence.field.version')}: ${notSupplied}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge tone="neutral">{t(`evidence.kind.${evidence.kind}`)}</StatusBadge>
          <StatusBadge tone={QUALITY_TONE[evidence.quality]}>{t(`evidence.quality.${evidence.quality}`)}</StatusBadge>
        </div>
      </div>

      <div className="mt-3">
        <p className="text-[15px] font-semibold leading-snug text-ink">{t(excerptLabelKey(evidence.kind))}</p>
        {local ? (
          <blockquote
            lang={local.language ?? undefined}
            className="mt-1 whitespace-pre-line border-l-3 border-line-strong pl-3 leading-snug text-ink"
          >
            {local.exact_excerpt}
          </blockquote>
        ) : hasExcerpt(evidence) ? (
          <blockquote
            lang={evidence.original_language ?? 'de'}
            className="mt-1 whitespace-pre-line border-l-3 border-line-strong pl-3 leading-snug text-ink"
          >
            {evidence.exact_excerpt}
          </blockquote>
        ) : (
          <p className="mt-1 text-[15px] leading-snug text-warning">{t('evidence.noExcerpt')}</p>
        )}
      </div>

      {local && (
        <details className="mt-2 text-[15px] leading-snug">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink">{t('evidence.otherEdition')}</summary>
          <p className="text-ink-muted">
            {[
              evidence.document_title,
              evidence.version,
              evidence.page_number !== null ? `${t('evidence.field.page')} ${evidence.page_number}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <blockquote
            lang={evidence.original_language ?? 'de'}
            className="mt-1 whitespace-pre-line border-l-3 border-line pl-3 text-ink"
          >
            {evidence.exact_excerpt}
          </blockquote>
          {originalUrl && (
            <a
              href={originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
            >
              {t('evidence.openOtherEdition')}
              <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
              <VisuallyHidden>{` ${t('evidence.opensNewWindow')}`}</VisuallyHidden>
            </a>
          )}
        </details>
      )}

      <dl className="mt-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[15px] leading-snug">
        {details.map((d) => (
          <div key={d.key} className="contents">
            <dt className="text-ink-muted">{d.label}</dt>
            <dd className={d.value ? 'break-words text-ink' : 'text-ink-muted'}>{d.value ?? notSupplied}</dd>
          </div>
        ))}
        {showSupports && (
          <div className="contents">
            <dt className="text-ink-muted">{t('evidence.field.supports')}</dt>
            <dd className="text-ink">{t(`evidence.dimension.${evidence.supports}`)}</dd>
          </div>
        )}
      </dl>

      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
        >
          {t('evidence.openSource')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          <VisuallyHidden>{` ${t('evidence.opensNewWindow')}`}</VisuallyHidden>
        </a>
      )}

      {evidence.rule_id && <TechnicalReference refs={[{ id: evidence.rule_id }]} className="mt-2" />}
    </article>
  );
}
