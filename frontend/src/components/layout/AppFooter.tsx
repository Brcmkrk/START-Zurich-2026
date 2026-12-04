import { useTranslation } from 'react-i18next';

/** Discreet footer: prototype disclaimer and the privacy promise. */
export function AppFooter() {
  const { t } = useTranslation();
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-4 text-[15px] leading-snug text-ink-muted sm:px-6">
        <p>{t('footer.disclaimer')}</p>
        <p className="mt-1">{t('footer.privacy')}</p>
      </div>
    </footer>
  );
}
