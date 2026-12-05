import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../../../components/ui';

export interface MissingEvidenceNoticeProps {
  /** Which conclusion lacks a source, e.g. "Impfbefugnis in der Apotheke". */
  conclusion?: string;
}

/**
 * Shown when the assessment service supplied no source passage for a conclusion: the conclusion is then not
 * presented as fully supported, and the pharmacist gets the verification pathway.
 */
export function MissingEvidenceNotice({ conclusion }: MissingEvidenceNoticeProps): JSX.Element {
  const { t } = useTranslation();
  return (
    <Alert tone="warning" live="off" title={t('evidence.missing.title')}>
      <p>{conclusion ? t('evidence.missing.bodyFor', { conclusion }) : t('evidence.missing.body')}</p>
      <p className="mt-1">{t('evidence.missing.verify')}</p>
    </Alert>
  );
}
