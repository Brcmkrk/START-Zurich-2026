import { useCallback, useEffect, useRef, useState } from 'react';
import { AppHeader } from '../components/layout/AppHeader';
import { AppFooter } from '../components/layout/AppFooter';
import { ApiTargetWarning } from '../components/layout/ApiTargetWarning';
import { SkipLink } from '../components/layout/SkipLink';
import { AssessmentPage } from '../features/assessment/AssessmentPage';
import { CounterPage } from '../features/counter/CounterPage';
import { SourcesPage } from '../features/sources/SourcesPage';
import { AboutPage } from '../features/about/AboutPage';
import { VoiceAgentPage } from '../features/voice-agent/VoiceAgentPage';
import { VoiceDeskProvider } from '../features/voice-agent/VoiceDeskProvider';
import { useAssessmentSession } from './session';
import { viewHeadingId, type View } from './views';

/**
 * The shell: one header with the main navigation, one main area, one footer, on every view. The pharmacist lands on
 * the Impfberatung (Bora's decision on #55, 5 Dec 13:08); the five-section form stays a navigation item.
 * All views stay mounted and inactive ones are hidden, so moving between them never loses a case or form input.
 * Clearing the form starts a new form session only; the Impfberatung keeps its case until its own "Neuer Fall".
 * The voice desk (#95) is one live connection to the local voice loop for the whole tab: the Voice agent view, the
 * badge in the top bar and the callback queue on the counter and the assessment read it. Opening a call from the
 * queue lands on the counter, which runs the call's facts through /api/decide like a typed case.
 */
export function App() {
  const { sessionId } = useAssessmentSession();
  const [view, setView] = useState<View>('counter');
  const navigated = useRef(false);

  const navigate = useCallback((next: View) => {
    navigated.current = true;
    setView(next);
  }, []);

  useEffect(() => {
    if (!navigated.current) return;
    document.getElementById(viewHeadingId(view))?.focus();
    window.scrollTo({ top: 0 });
  }, [view]);

  const openCounter = useCallback(() => navigate('counter'), [navigate]);

  return (
    <VoiceDeskProvider onOpenCall={openCounter}>
      <div className="flex min-h-screen flex-col">
        <SkipLink targetId="main" />
        <AppHeader view={view} onNavigate={navigate} />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:py-8">
          <ApiTargetWarning />
          <div hidden={view !== 'counter'}>
            <CounterPage />
          </div>
          <div hidden={view !== 'voice'}>
            <VoiceAgentPage active={view === 'voice'} />
          </div>
          <div hidden={view !== 'assessment'}>
            <AssessmentPage key={sessionId} />
          </div>
          <div hidden={view !== 'sources'}>
            <SourcesPage active={view === 'sources'} />
          </div>
          <div hidden={view !== 'about'}>
            <AboutPage />
          </div>
        </main>
        <AppFooter />
      </div>
    </VoiceDeskProvider>
  );
}
