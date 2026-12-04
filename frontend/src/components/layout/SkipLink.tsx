import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

export interface SkipLinkProps {
  targetId: string;
}

/**
 * "Skip to content", visible only on keyboard focus. Focus moves in script so the URL never gets a #hash
 * (the app keeps nothing in the URL).
 */
export function SkipLink({ targetId }: SkipLinkProps) {
  const { t } = useTranslation();

  function onClick(e: MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    const target = document.getElementById(targetId);
    if (target) {
      target.focus();
      target.scrollIntoView({ block: 'start' });
    }
  }

  return (
    <a
      href={`#${targetId}`}
      onClick={onClick}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-sm focus:border focus:border-primary focus:bg-surface focus:px-4 focus:py-2 focus:font-semibold focus:text-primary focus:shadow-sm"
    >
      {t('app.skipToContent')}
    </a>
  );
}
