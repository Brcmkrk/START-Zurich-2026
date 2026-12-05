import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchMeta } from '../../lib/api/meta';
import type { SourceCheck } from '../../types/api';
import { READER_CONTEXT } from '../../lib/config';

/**
 * The counter's footer line under every view: the privacy promise, the prototype disclaimer, and the engine's rules
 * version with the start-up source check (GET /api/meta), so the pharmacist sees which pack answered and whether every
 * cited passage was still found in it. Without a backend (demo mode) the version line is left out.
 */
export function AppFooter() {
  const { t } = useTranslation();
  const meta = useQuery({ queryKey: ['meta'], queryFn: ({ signal }) => fetchMeta(signal), staleTime: Infinity, retry: 1 });
  const version = typeof meta.data?.rules_version === 'string' ? meta.data.rules_version : null;
  const check = sourceCheckLine(meta.data?.source_check, t);
  return (
    <footer className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6">
      <div className="cx-foot">
        <span>{t('footer.privacy', READER_CONTEXT)}</span>
        <span>{t('footer.disclaimer')}</span>
        {version ? (
          <span data-testid="rules-version">
            {t('footer.rulesVersion', { version })}
            {check ? (
              <>
                {' · '}
                <span data-status={check.status} className={check.status === 'changed' ? 'text-error' : undefined}>
                  {check.text}
                </span>
              </>
            ) : null}
          </span>
        ) : null}
      </div>
    </footer>
  );
}

function sourceCheckLine(
  sc: SourceCheck | undefined,
  t: (key: string, vars?: Record<string, unknown>) => string,
): { status: SourceCheck['status']; text: string } | null {
  if (!sc || typeof sc.checked !== 'number') return null;
  switch (sc.status) {
    case 'ok':
      return { status: sc.status, text: t('footer.sourcesOk', { count: sc.checked }) };
    case 'partial':
      return { status: sc.status, text: t('footer.sourcesPartial', { checked: sc.checked, total: sc.checked + sc.unchecked }) };
    case 'changed':
      return { status: sc.status, text: t('footer.sourcesChanged', { count: Array.isArray(sc.changed) ? sc.changed.length : 0 }) };
    case 'unchecked':
      return { status: sc.status, text: t('footer.sourcesUnchecked') };
    default:
      return null;
  }
}
