import { useMemo, type JSX } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ExternalLink, RotateCcw } from 'lucide-react';
import { Alert, Button, LoadingState, Panel, StatusBadge, VisuallyHidden } from '../../components/ui';
import { viewHeadingId } from '../../app/views';
import { fetchMeta } from '../../lib/api/meta';
import { formatIsoDate } from '../../lib/date';
import type { Citation } from '../../types/api';
import type { EvidenceKind, SourceCatalogue, SourceCatalogueEntry } from '../results/types';
import { excerptLabelKey, safeHttpsUrl } from '../results/components/evidenceFormat';
import { SOURCE_CATALOGUE, isApprovedSourceUrl, mergeCatalogue } from './catalogue';

/** The sheets of the cantonal table (T01), in the workbook's order. Descriptions only, no data. */
const T01_SHEETS = ['Overview', 'Rules', 'Cantons', 'National_2027', 'README'] as const;

/** Column headers of the T01 "Rules" sheet, exactly as the workbook names them, with an i18n key for the meaning. */
const T01_RULES_COLUMNS: { name: string; key: string }[] = [
  { name: 'Canton', key: 'canton' },
  { name: 'Vaccine', key: 'vaccine' },
  { name: 'Pharmacist may vaccinate', key: 'pharmacist' },
  { name: 'Min. age', key: 'minAge' },
  { name: 'Prescription needed', key: 'prescription' },
  { name: 'Vaccine-specific note', key: 'note' },
  { name: 'pharmaSuisse 11.11.2026', key: 'pharmaSuisse' },
  { name: 'Status', key: 'status' },
  { name: 'Source', key: 'source' },
  { name: 'Source URL', key: 'sourceUrl' },
  { name: 'Source date', key: 'sourceDate' },
];

/** How a passage is labelled: T01 is a dataset extract, RULE is the engine's own rule text, the rest documents. */
function kindForDocId(docId: string): EvidenceKind {
  if (docId === 'T01') return 'dataset_extract';
  if (docId === 'RULE') return 'rule_text';
  return 'document';
}

/**
 * Reference sources: the source catalogue (D01-D05 and T01 from the challenge's source list, merged with what
 * GET /api/meta reports), a description of the cantonal table's sheets and columns, and the passages the
 * assessment service reports. Only approved https links are shown (host listed in the catalogue or in meta), and
 * they open only when clicked. The page describes sources; it applies no rule. Meta is loaded only while shown.
 */
export function SourcesPage({ active }: { active: boolean }): JSX.Element {
  const { t } = useTranslation();
  const meta = useQuery({ queryKey: ['meta'], queryFn: ({ signal }) => fetchMeta(signal), enabled: active });
  const catalogue: SourceCatalogue = useMemo(
    () => (meta.data ? mergeCatalogue(meta.data) : SOURCE_CATALOGUE),
    [meta.data],
  );
  const entries = Object.values(catalogue);
  const reported = meta.data?.sources ?? [];
  // Meta lists documents; only entries that carry a passage are shown as passages (the rest is in the catalogue).
  const passages = reported.filter((c) => typeof c.quote === 'string' && c.quote.trim() !== '');

  return (
    <div className="flex flex-col gap-6">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1
          id={viewHeadingId('sources')}
          tabIndex={-1}
          className="text-3xl font-semibold leading-tight text-ink focus:outline-none"
        >
          {t('sources.title')}
        </h1>
        <p className="text-ink">{t('sources.intro')}</p>
        <p className="text-ink-muted">{t('sources.contractDocuments')}</p>
      </header>

      {meta.isPending && meta.fetchStatus !== 'idle' && <LoadingState label={t('sources.loading')} />}

      {meta.isError && (
        <Alert
          tone="warning"
          title={t('sources.unavailableTitle')}
          actions={
            <Button
              variant="secondary"
              icon={<RotateCcw aria-hidden="true" className="size-5 shrink-0" />}
              loading={meta.isFetching}
              onClick={() => void meta.refetch()}
            >
              {t('common.retry')}
            </Button>
          }
        >
          <p>{t('sources.unavailableBody')}</p>
          <p className="mt-1">{t('sources.catalogueStatic')}</p>
        </Alert>
      )}

      <Panel as="section" title={t('sources.catalogueTitle')}>
        <p className="max-w-3xl text-ink-muted">{t('sources.catalogueIntro')}</p>
        {meta.isSuccess && (
          <p role="status" className="mt-1 text-ink-muted">
            {reported.length > 0
              ? `${t('sources.listTitle')}: ${t('sources.count', { count: reported.length })}`
              : t('sources.empty')}
          </p>
        )}
        <ul className="mt-3 flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.source_id}>
              <CatalogueEntry entry={entry} catalogue={catalogue} />
            </li>
          ))}
        </ul>
      </Panel>

      <Panel as="section" title={t('sources.t01Title')}>
        <p className="max-w-3xl text-ink">{t('sources.t01Intro')}</p>

        <h3 className="mt-4 font-semibold leading-snug text-ink">{t('sources.t01SheetsTitle')}</h3>
        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
          {T01_SHEETS.map((sheet) => (
            <div key={sheet} className="contents">
              <dt lang="en" className="font-mono text-[15px] text-ink">
                {sheet}
              </dt>
              <dd className="mb-1 leading-snug text-ink sm:mb-0">{t(`sources.sheet.${sheet}`)}</dd>
            </div>
          ))}
        </dl>

        <h3 className="mt-4 font-semibold leading-snug text-ink">{t('sources.t01RulesTitle')}</h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[15px] leading-snug">
            <caption className="sr-only">{t('sources.t01RulesTitle')}</caption>
            <thead>
              <tr className="border-b border-line-strong">
                <th scope="col" className="py-1.5 pr-4 font-semibold text-ink">
                  {t('sources.columnHeader.name')}
                </th>
                <th scope="col" className="py-1.5 font-semibold text-ink">
                  {t('sources.columnHeader.meaning')}
                </th>
              </tr>
            </thead>
            <tbody>
              {T01_RULES_COLUMNS.map((col) => (
                <tr key={col.name} className="border-b border-line align-top">
                  <th scope="row" lang="en" className="whitespace-nowrap py-1.5 pr-4 font-mono font-normal text-ink">
                    {col.name}
                  </th>
                  <td className="py-1.5 text-ink">{t(`sources.col.${col.key}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4">
          <Alert tone="info" live="off" title={t('sources.precedenceTitle')}>
            <p>{t('sources.precedenceNote')}</p>
            <p className="mt-1">{t('sources.precedenceScope')}</p>
          </Alert>
        </div>
      </Panel>

      {passages.length > 0 && (
        <Panel as="section" title={t('sources.passagesTitle')}>
          <ul className="flex flex-col gap-3">
            {passages.map((c, index) => (
              <li key={`${c.doc_id}-${c.page ?? 'x'}-${index}`}>
                <ReportedPassage citation={c} catalogue={catalogue} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

/** Approved https links only: https, and the host appears in the catalogue or in what meta reported. */
function approvedLinks(urls: (string | null | undefined)[], catalogue: SourceCatalogue): string[] {
  const out: string[] = [];
  for (const url of urls) {
    const safe = safeHttpsUrl(url);
    if (safe && isApprovedSourceUrl(safe, catalogue) && !out.includes(safe)) out.push(safe);
  }
  return out;
}

function SourceLink({ url }: { url: string }): JSX.Element {
  const { t } = useTranslation();
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
    >
      {t('sources.openLink', { host: new URL(url).host })}
      <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
      <VisuallyHidden>{` ${t('evidence.opensNewWindow')}`}</VisuallyHidden>
    </a>
  );
}

function CatalogueEntry({ entry, catalogue }: { entry: SourceCatalogueEntry; catalogue: SourceCatalogue }): JSX.Element {
  const { t, i18n } = useTranslation();
  const notSupplied = t('evidence.notSupplied');
  const date = (value: string | null) => (value ? formatIsoDate(value, i18n.language, 'long') : null);
  const links = approvedLinks(entry.urls, catalogue);
  const language = entry.original_language
    ? t(`sources.language.${entry.original_language}`, { defaultValue: entry.original_language.toUpperCase() })
    : null;

  const rows: { key: string; label: string; value: string | null }[] = [
    { key: 'publisher', label: t('sources.field.publisher'), value: entry.publisher },
    { key: 'version', label: t('sources.field.version'), value: entry.version },
    { key: 'publication', label: t('sources.field.publicationDate'), value: date(entry.publication_date) },
    { key: 'effective', label: t('sources.field.effectiveDate'), value: date(entry.effective_date) },
    { key: 'type', label: t('sources.field.type'), value: entry.source_type ? t(`sources.type.${entry.source_type}`) : null },
    { key: 'language', label: t('sources.field.language'), value: language },
    { key: 'pages', label: t('sources.field.pages'), value: entry.pages !== null ? String(entry.pages) : null },
    { key: 'purpose', label: t('sources.field.purpose'), value: entry.purposeKey ? t(entry.purposeKey) : null },
  ];

  return (
    <article className="rounded-sm border border-line bg-page p-3" aria-label={`${entry.source_id}: ${entry.title}`}>
      <h3 className="font-semibold leading-snug text-ink">
        <span className="mr-2 inline-block rounded-sm border border-line-strong bg-surface px-1.5 font-mono text-[14px] leading-6 text-ink">
          {entry.source_id}
        </span>
        {entry.title}
      </h3>
      <dl className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[15px] leading-snug">
        {rows.map((r) => (
          <div key={r.key} className="contents">
            <dt className="text-ink-muted">{r.label}</dt>
            <dd className={r.value ? 'break-words text-ink' : 'text-ink-muted'}>{r.value ?? notSupplied}</dd>
          </div>
        ))}
      </dl>
      {links.length > 0 ? (
        <div className="mt-1 flex flex-wrap gap-x-4">
          {links.map((url) => (
            <SourceLink key={url} url={url} />
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[15px] leading-snug text-ink-muted">{t('sources.noLink')}</p>
      )}
    </article>
  );
}

function ReportedPassage({ citation, catalogue }: { citation: Citation; catalogue: SourceCatalogue }): JSX.Element {
  const { t } = useTranslation();
  const kind = kindForDocId(citation.doc_id);
  const links = approvedLinks([citation.url], catalogue);
  const lang = catalogue[citation.doc_id]?.original_language ?? 'de';
  const details = [
    citation.version ? `${t('sources.field.version')}: ${citation.version}` : null,
    typeof citation.page === 'number' ? t('citation.page', { page: citation.page }) : null,
    citation.section ? t('citation.section', { section: citation.section }) : null,
  ].filter((v): v is string => v !== null);

  return (
    <article className="rounded-sm border border-line bg-page p-3" aria-label={`${citation.doc_id}: ${citation.title}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold leading-snug text-ink">
          <span className="mr-2 inline-block rounded-sm border border-line-strong bg-surface px-1.5 font-mono text-[14px] leading-6 text-ink">
            {citation.doc_id}
          </span>
          {citation.title}
        </h3>
        <StatusBadge tone="neutral">{t(`evidence.kind.${kind}`)}</StatusBadge>
      </div>
      {details.length > 0 && <p className="mt-0.5 text-[15px] leading-snug text-ink-muted">{details.join(' · ')}</p>}
      {typeof citation.quote === 'string' && citation.quote.trim() !== '' && (
        <div className="mt-2">
          <p className="text-[15px] font-semibold leading-snug text-ink">{t(excerptLabelKey(kind))}</p>
          <blockquote lang={lang} className="mt-1 whitespace-pre-line border-l-3 border-line-strong pl-3 leading-snug text-ink">
            {citation.quote}
          </blockquote>
        </div>
      )}
      {links.map((url) => (
        <SourceLink key={url} url={url} />
      ))}
    </article>
  );
}
