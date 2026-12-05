import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../../../components/ui';
import type { Dimension, DimensionResult, VaccineResult } from '../types';
import { DIMENSION_LABEL_KEY } from './DimensionList';
import { vaccineDisplayName } from './VaccineRow';

const DIMENSIONS: Dimension[] = ['status', 'recommendation', 'pharmacy', 'coverage_today', 'coverage_2027', 'medical_order'];

function cells(v: VaccineResult): [Dimension, DimensionResult][] {
  return DIMENSIONS.flatMap((d) => {
    const cell = v[d];
    return cell ? [[d, cell] as [Dimension, DimensionResult]] : [];
  });
}

export interface SafetyBannerProps {
  vaccines: VaccineResult[];
}

/**
 * Restrictions and open information, prominent and above the details. It lists what the engine flagged and nothing
 * else: it never shows a global "safe" or green state, and renders nothing when there is nothing to flag.
 */
export function SafetyBanner({ vaccines }: SafetyBannerProps): JSX.Element | null {
  const { t } = useTranslation();
  const restricted = vaccines.filter((v) => v.evaluated && v.hasRestriction);
  const open = vaccines.filter((v) => v.evaluated && v.hasOpenInformation);
  if (restricted.length === 0 && open.length === 0) return null;

  const label = (d: Dimension, cell: DimensionResult) =>
    `${t(cell.labelKey, { defaultValue: cell.value ?? '' })} (${t(DIMENSION_LABEL_KEY[d])})`;

  return (
    <div className="space-y-3">
      {restricted.length > 0 && (
        <Alert tone="error" live="off" title={t('results.safety.restrictionsTitle')}>
          <p>{t('results.safety.restrictionsIntro')}</p>
          <ul className="mt-2 space-y-1.5">
            {restricted.map((v) => {
              const flagged = cells(v).filter(([, c]) => c.tone === 'restriction');
              return (
                <li key={v.vaccine_id}>
                  <span className="font-semibold">{vaccineDisplayName(t, v)}:</span>{' '}
                  {flagged.length > 0
                    ? flagged.map(([d, c]) => label(d, c)).join('; ')
                    : t('results.indicator.restriction')}
                </li>
              );
            })}
          </ul>
        </Alert>
      )}
      {open.length > 0 && (
        <Alert tone="warning" live="off" title={t('results.safety.openTitle')}>
          <p>{t('results.safety.openIntro')}</p>
          <ul className="mt-2 space-y-1.5">
            {open.map((v) => {
              const flagged = cells(v).filter(([, c]) => c.open);
              return (
                <li key={v.vaccine_id}>
                  <span className="font-semibold">{vaccineDisplayName(t, v)}:</span>{' '}
                  {flagged.length > 0
                    ? flagged.map(([d]) => t(DIMENSION_LABEL_KEY[d])).join(', ')
                    : t('results.indicator.open')}
                </li>
              );
            })}
          </ul>
        </Alert>
      )}
    </div>
  );
}
