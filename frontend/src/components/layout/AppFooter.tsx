import { useTranslation } from 'react-i18next';

/** The counter's footer line under every other view: the privacy promise and the prototype disclaimer. */
export function AppFooter() {
  const { t } = useTranslation();
  return (
    <footer className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6">
      <div className="cx-foot">
        <span>{t('footer.privacy')}</span>
        <span>{t('footer.disclaimer')}</span>
      </div>
    </footer>
  );
}
