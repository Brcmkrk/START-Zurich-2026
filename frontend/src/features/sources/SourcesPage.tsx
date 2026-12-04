import type { JSX } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { Alert, Button, CitationList, LoadingState, Panel } from '../../components/ui';
import { viewHeadingId } from '../../app/views';
import { fetchMeta } from '../../lib/api/meta';

/**
 * Reference sources. The list comes only from GET /api/meta (the engine's own sources with document, version and
 * passage); the frontend adds no source of its own. The one fixed sentence names the documents the API contract
 * itself names (contracts/openapi.yaml, info.description). Loaded only while the page is shown.
 */
export function SourcesPage({ active }: { active: boolean }): JSX.Element {
  const { t } = useTranslation();
  const meta = useQuery({ queryKey: ['meta'], queryFn: ({ signal }) => fetchMeta(signal), enabled: active });
  const sources = meta.data?.sources ?? [];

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
          {t('sources.unavailableBody')}
        </Alert>
      )}

      {meta.isSuccess && (
        <Panel as="section" title={t('sources.listTitle')}>
          <p role="status" className="mb-3 text-ink-muted">
            {t('sources.count', { count: sources.length })}
          </p>
          {sources.length > 0 ? <CitationList citations={sources} /> : <p className="text-ink">{t('sources.empty')}</p>}
        </Panel>
      )}
    </div>
  );
}
