import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { View } from '../../app/views';
import { LanguageSwitcher } from './LanguageSwitcher';
import { MainNav } from './MainNav';

export interface AppHeaderProps {
  view: View;
  onNavigate: (view: View) => void;
}

/**
 * Compact header. Desktop: brand, navigation, language in one row.
 * Phone: brand and language on the first row, navigation as a full-width row below.
 */
export function AppHeader({ view, onNavigate }: AppHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="border-b border-line bg-surface">
      <div aria-hidden="true" className="h-[3px] bg-accent" />
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
        <div className="order-1 flex min-w-0 flex-1 items-center gap-3 lg:flex-none">
          <ShieldCheck aria-hidden="true" className="size-8 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-lg font-bold leading-tight text-ink">
              <span>{t('app.name')}</span>
              <span className="rounded-sm border border-line-strong px-1.5 py-px text-[13px] font-semibold leading-snug text-ink-muted">
                {t('app.prototypeBadge')}
              </span>
            </p>
            <p className="text-[15px] leading-tight text-ink-muted">{t('app.subtitle')}</p>
          </div>
        </div>
        <div className="order-3 w-full lg:order-2 lg:w-auto lg:flex-1">
          <MainNav view={view} onNavigate={onNavigate} />
        </div>
        <div className="order-2 shrink-0 lg:order-3">
          <LanguageSwitcher />
        </div>
      </div>
    </header>
  );
}
