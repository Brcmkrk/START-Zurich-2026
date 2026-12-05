import { useTranslation } from 'react-i18next';
import { deskBadge } from './model';
import { useOptionalVoiceDesk } from './VoiceDeskProvider';
import './voice-agent.css';

/**
 * Next to "Voice agent" in the top bar: a dot while a call rings, else the number of callbacks waiting. Nothing when
 * the agent is off. The visible mark is decorative; screen readers get the words.
 */
export function VoiceNavBadge() {
  const { t } = useTranslation();
  const desk = useOptionalVoiceDesk();
  const badge = desk ? deskBadge(desk.state) : null;
  if (!badge) return null;
  if (badge.kind === 'dot') {
    return (
      <span className="va-badge va-badge--dot" data-testid="voice-badge" data-badge="ringing">
        <span className="sr-only">{t('voiceAgent.badge.ringing')}</span>
      </span>
    );
  }
  return (
    <span className="va-badge" data-testid="voice-badge" data-badge="count">
      <span aria-hidden="true">{badge.count}</span>
      <span className="sr-only">{t('voiceAgent.badge.waiting', { count: badge.count })}</span>
    </span>
  );
}
