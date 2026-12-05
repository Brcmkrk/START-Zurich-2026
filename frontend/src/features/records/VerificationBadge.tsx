import { Ban } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StatusBadge, type Tone } from '../../components/ui';
import type { VerificationStatus } from '../assessment/model';

const TONE: Record<VerificationStatus, Tone> = {
  verified: 'success',
  needs_review: 'warning',
  unreadable: 'error',
  information_missing: 'warning',
  excluded: 'neutral',
};

/** The verification state of one record: icon plus text, never colour alone. */
export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const { t } = useTranslation();
  return (
    <StatusBadge
      tone={TONE[status]}
      icon={status === 'excluded' ? <Ban aria-hidden="true" className="size-4 shrink-0" /> : undefined}
    >
      {t(`verification.${status}`)}
    </StatusBadge>
  );
}
