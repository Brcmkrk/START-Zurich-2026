import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Citation } from '../../types/api';
import { VisuallyHidden } from './VisuallyHidden';

export interface CitationListProps {
  citations: Citation[];
}

/** Only real web addresses become links (the contract example has placeholders such as "<runtime>"). */
function isWebUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** The sources behind a verdict: document, version, page or section, the exact passage and a link. */
export function CitationList({ citations }: CitationListProps) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-3">
      {citations.map((c, index) => {
        const meta = [
          c.doc_id,
          c.version,
          c.page !== null && c.page !== undefined ? t('citation.page', { page: c.page }) : null,
          c.section ? t('citation.section', { section: c.section }) : null,
        ].filter(Boolean);
        return (
          <li key={`${c.doc_id}-${c.page ?? 'x'}-${index}`} className="rounded-sm border border-line bg-page p-3">
            <p className="font-semibold leading-snug text-ink">{c.title}</p>
            <p className="mt-0.5 text-[15px] leading-snug text-ink-muted">{meta.join(' · ')}</p>
            {c.quote && (
              <blockquote className="mt-2 border-l-3 border-line-strong pl-3 leading-snug text-ink">
                <VisuallyHidden>{`${t('citation.quote')}: `}</VisuallyHidden>
                {c.quote}
              </blockquote>
            )}
            {isWebUrl(c.url) && (
              <a
                href={c.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
              >
                {t('citation.open')}
                <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
                <VisuallyHidden>{` ${t('citation.openExternal')}`}</VisuallyHidden>
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
