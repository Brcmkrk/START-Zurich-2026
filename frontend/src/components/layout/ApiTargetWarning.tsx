import { useTranslation } from 'react-i18next';
import { Alert } from '../ui';
import { API_BASE, isRemoteApiBase } from '../../lib/config';

/** Visible warning when VITE_API_BASE points to another machine: entries would then leave this device. */
export function ApiTargetWarning({ base = API_BASE }: { base?: string }) {
  const { t } = useTranslation();
  if (!isRemoteApiBase(base)) return null;
  return (
    <div className="mb-6">
      <Alert tone="warning" title={t('app.remoteApi.title')}>
        <p className="break-words">{t('app.remoteApi.body', { base })}</p>
      </Alert>
    </div>
  );
}
