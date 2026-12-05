import { useTranslation } from 'react-i18next';
import { cx } from '../ui/cx';
import { VIEWS, type View } from '../../app/views';

export interface MainNavProps {
  view: View;
  onNavigate: (view: View) => void;
}

/** New assessment / Reference sources / About. In-memory navigation: nothing is written to the URL. */
export function MainNav({ view, onNavigate }: MainNavProps) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('nav.label')}>
      <ul className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:flex lg:justify-end">
        {VIEWS.map((v) => {
          const current = v === view;
          return (
            <li key={v}>
              <button
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => onNavigate(v)}
                className={cx(
                  'inline-flex min-h-11 w-full items-center justify-center rounded-sm px-3 py-2 text-center text-[15px] font-semibold leading-tight sm:text-base',
                  // The current page is marked by a bottom rule and weight, not only by colour.
                  current
                    ? 'bg-primary-soft text-primary-hover shadow-[inset_0_-3px_0_var(--color-primary)]'
                    : 'text-ink hover:bg-page',
                )}
              >
                {t(`nav.${v}`)}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
