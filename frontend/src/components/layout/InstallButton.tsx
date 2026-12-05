import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { canInstall, install, installPending, onInstallChange } from '../../lib/install';

/** 'Install app' beside the language switch, shown only where the browser can install the app. */
export function InstallButton() {
  const { t } = useTranslation();
  const available = useSyncExternalStore(onInstallChange, canInstall, () => false);
  const busy = useSyncExternalStore(onInstallChange, installPending, () => false);
  if (!available) return null;
  return (
    <button
      type="button"
      className="cx-link cx-install"
      aria-disabled={busy || undefined}
      onClick={() => {
        if (busy) return;
        void install().catch((e) => console.error(e));
      }}
    >
      {t('app.install')}
    </button>
  );
}
