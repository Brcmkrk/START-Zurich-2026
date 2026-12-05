import { useTranslation } from 'react-i18next';
import { VIEWS, type View } from '../../app/views';
import { VoiceNavBadge } from '../../features/voice-agent/VoiceNavBadge';

export interface MainNavProps {
  view: View;
  onNavigate: (view: View) => void;
}

/** Impfberatung / Sprachagent (with its badge) / Ausführliche Anamnese / Referenzquellen / Über VaxGuide CH, in VIEWS
 * order. In-memory navigation: nothing is written to the URL. */
export function MainNav({ view, onNavigate }: MainNavProps) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('nav.label')} className="cx-views">
      <ul className="cx-views-list">
        {VIEWS.map((v) => (
          <li key={v}>
            <button
              type="button"
              className="cx-link"
              aria-current={v === view ? 'page' : undefined}
              onClick={() => onNavigate(v)}
            >
              {t(`nav.${v}`)}
              {v === 'voice' ? <VoiceNavBadge /> : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
