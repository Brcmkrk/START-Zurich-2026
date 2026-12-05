import { InstallButton } from './InstallButton';
import { useTranslation } from 'react-i18next';
import type { View } from '../../app/views';
import { Mark } from '../../features/counter/Mark';
import { LanguageSwitcher } from './LanguageSwitcher';
import { MainNav } from './MainNav';

export interface AppHeaderProps {
  view: View;
  onNavigate: (view: View) => void;
}

/**
 * The one header of every view: mark and name (back to the Impfberatung), the views as underlined links (the current
 * one in blue with a heavy rule), install, language. One 2px black rule closes it.
 */
export function AppHeader({ view, onNavigate }: AppHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="mx-auto w-full max-w-6xl px-4 pt-6 sm:px-6">
      <div className="cx-top">
        <button type="button" className="cx-brand cx-brand--link" onClick={() => onNavigate('counter')}>
          <Mark />
          {t('app.name')}
          <span className="cx-badge">{t('app.prototypeBadge')}</span>
        </button>
        <MainNav view={view} onNavigate={onNavigate} />
        <InstallButton />
        <LanguageSwitcher />
      </div>
    </header>
  );
}
