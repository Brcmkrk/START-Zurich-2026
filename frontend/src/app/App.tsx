import { useCallback, useEffect, useRef, useState } from 'react';
import { AppHeader } from '../components/layout/AppHeader';
import { AppFooter } from '../components/layout/AppFooter';
import { SkipLink } from '../components/layout/SkipLink';
import { AssessmentPage } from '../features/assessment/AssessmentPage';
import { CounterPage } from '../features/counter/CounterPage';
import { SourcesPage } from '../features/sources/SourcesPage';
import { AboutPage } from '../features/about/AboutPage';
import { useAssessmentSession } from './session';
import { viewHeadingId, type View } from './views';

/**
 * The shell: header, one main area, footer. The pharmacist lands on the counter screen, which draws its own flat
 * header (reference date, language, new case) and footer.
 * All views stay mounted and inactive ones are hidden, so moving between them never loses form input.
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

  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink targetId="main" />
      {view !== 'counter' ? <AppHeader view={view} onNavigate={navigate} /> : null}
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:py-8">
        <div hidden={view !== 'counter'}>
          <CounterPage key={sessionId} onNavigate={navigate} />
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
      {view !== 'counter' ? <AppFooter /> : null}
    </div>
  );
}
