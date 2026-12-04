import { useRef, useState } from 'react';
import { ShieldCheck, RotateCcw, Mic, MicOff } from 'lucide-react';
import { UI_TEXT } from './i18n';
import { CANTONS, MOCK_BOOKLET, getMockDecision } from './mockData';
import { BookletRead, Decision, Lang, Patient, VaccineDecision } from './types';

type NavTab = 'assessment' | 'sources' | 'about';

const INITIAL_PATIENT: Patient = {
  birth_date: '1971-03-14',
  canton: 'ZH',
  pregnant: false,
  immunodeficiency: null,
  conditions: null,
  vaccination_record_available: true,
  history: [],
};

function statusColor(status: VaccineDecision['status']): string {
  switch (status) {
    case 'due_now':
    case 'booster_due':
    case 'catch_up':
      return 'badge badge-green';
    case 'doctor_needed':
      return 'badge badge-red';
    case 'info_missing':
      return 'badge badge-amber';
    default:
      return 'badge badge-gray';
  }
}

export function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('vaxguide_lang');
    return saved === 'fr' || saved === 'en' || saved === 'it' ? saved : 'de';
  });
  const [tab, setTab] = useState<NavTab>('assessment');
  const [patient, setPatient] = useState<Patient>(INITIAL_PATIENT);
  const [decision, setDecision] = useState<Decision>(() =>
    getMockDecision({ today: '2026-12-05', language: lang, patient: INITIAL_PATIENT })
  );
  const [booklet, setBooklet] = useState<BookletRead | null>(null);
  const [bookletPreviewUrl, setBookletPreviewUrl] = useState<string | null>(null);
  const [replayMode, setReplayMode] = useState(false);
  const [usingMock, setUsingMock] = useState(true);
  const [openCalc, setOpenCalc] = useState<Record<string, boolean>>({});
  const [openSources, setOpenSources] = useState<Record<string, boolean>>({});
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const t = UI_TEXT[lang];

  async function runDecide(nextPatient: Patient, nextLang: Lang = lang, forceReplay: boolean = replayMode) {
    const payload = { today: '2026-12-05', language: nextLang, patient: nextPatient };
    if (forceReplay) {
      setDecision(getMockDecision(payload));
      setUsingMock(true);
      return;
    }
    try {
      const res = await fetch('/api/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Backend error');
      const data: Decision = await res.json();
      setDecision(data);
      setUsingMock(false);
    } catch {
      setDecision(getMockDecision(payload));
      setUsingMock(true);
    }
  }

  function handleLanguageChange(nextLang: Lang) {
    localStorage.setItem('vaxguide_lang', nextLang);
    setLang(nextLang);
    runDecide(patient, nextLang);
  }

  function handleNewAssessment() {
    setPatient(INITIAL_PATIENT);
    setBooklet(null);
    if (bookletPreviewUrl) {
      URL.revokeObjectURL(bookletPreviewUrl);
      setBookletPreviewUrl(null);
    }
    setOpenCalc({});
    setOpenSources({});
    setTab('assessment');
    runDecide(INITIAL_PATIENT, lang);
  }

  function applyVoiceTranscript(transcript: string) {
    const lower = transcript.toLowerCase();
    const next: Patient = { ...patient };
    const matchedCanton = CANTONS.find((c) => new RegExp(`\\b${c.toLowerCase()}\\b`).test(lower));
    if (matchedCanton) next.canton = matchedCanton;
    if (/schwanger|enceinte|pregnant/.test(lower)) next.pregnant = true;
    if (/immunschwäche|immunodéficience|immunodeficiency/.test(lower)) next.immunodeficiency = 'moderate';
    setPatient(next);
    runDecide(next, lang);
  }

  async function handleVoiceToggle() {
    if (listening && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setListening(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceNote(t.voiceUnsupported);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const form = new FormData();
        form.append('audio', blob, 'recording.webm');
        form.append('language', lang);
        try {
          const res = await fetch('/api/voice/transcribe', { method: 'POST', body: form });
          if (!res.ok) throw new Error('Local transcription unavailable');
          const data: { transcript?: string } = await res.json();
          if (data.transcript) {
            setVoiceNote(data.transcript);
            applyVoiceTranscript(data.transcript);
          }
        } catch {
          setVoiceNote(t.voiceUnsupported);
        }
      };
      mediaRecorderRef.current = recorder;
      setListening(true);
      setVoiceNote(null);
      recorder.start();
    } catch {
      setListening(false);
      setVoiceNote(t.voiceUnsupported);
    }
  }

  function handleQuestionAnswer(field: string, value: string) {
    const nextPatient: Patient = {
      ...patient,
      [field]: value === 'true' ? true : value === 'false' ? false : value,
    };
    setPatient(nextPatient);
    runDecide(nextPatient, lang);
  }

  async function handleBookletUpload(file?: File) {
    if (!file) {
      setBooklet(MOCK_BOOKLET);
      return;
    }
    if (bookletPreviewUrl) URL.revokeObjectURL(bookletPreviewUrl);
    setBookletPreviewUrl(URL.createObjectURL(file));
    const form = new FormData();
    form.append('image', file);
    form.append('language', lang);
    try {
      const res = await fetch('/api/booklet/read', { method: 'POST', body: form });
      if (!res.ok) throw new Error('Backend error');
      const data: BookletRead = await res.json();
      setBooklet(data);
      setUsingMock(false);
    } catch {
      setBooklet(MOCK_BOOKLET);
      setUsingMock(true);
    }
  }

  function confirmBookletDate(entryId: string, chosenDate: string) {
    if (!booklet) return;
    const updatedEntries = booklet.entries.map((e) =>
      e.id === entryId ? { ...e, date: chosenDate, unclear: false } : e
    );
    setBooklet({ ...booklet, entries: updatedEntries });
    const entry = updatedEntries.find((e) => e.id === entryId);
    if (entry) {
      const nextHistory = [
        ...patient.history,
        {
          vaccine: entry.vaccine,
          date: chosenDate,
          product: entry.product ?? null,
          source: 'booklet' as const,
          confirmed: true,
        },
      ];
      const nextPatient = { ...patient, history: nextHistory };
      setPatient(nextPatient);
      runDecide(nextPatient, lang);
    }
  }

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <ShieldCheck size={28} aria-hidden="true" />
          <div>
            <h1>{t.title}</h1>
            <p className="subtitle">{t.subtitle}</p>
          </div>
        </div>

        <nav className="nav" aria-label="Primary">
          <button
            className={tab === 'assessment' ? 'nav-btn active' : 'nav-btn'}
            onClick={() => setTab('assessment')}
          >
            {t.navAssessment}
          </button>
          <button
            className={tab === 'sources' ? 'nav-btn active' : 'nav-btn'}
            onClick={() => setTab('sources')}
          >
            {t.navSources}
          </button>
          <button
            className={tab === 'about' ? 'nav-btn active' : 'nav-btn'}
            onClick={() => setTab('about')}
          >
            {t.navAbout}
          </button>
        </nav>

        <div className="header-controls">
          <span className="pill">{t.todayBadge}</span>
          {usingMock && <span className="pill pill-amber">{t.mockBadge}</span>}
          <label className="pill" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <input
              type="checkbox"
              checked={replayMode}
              onChange={(e) => {
                const next = e.target.checked;
                setReplayMode(next);
                runDecide(patient, lang, next);
              }}
            />
            <span>{t.replayModeLabel}</span>
          </label>
          <button className="secondary-btn reset-btn" onClick={handleNewAssessment}>
            <RotateCcw size={16} aria-hidden="true" />
            <span>{t.newAssessment}</span>
          </button>
          <div className="lang-switch" role="group" aria-label="Language">
            {(['de', 'fr', 'en'] as Lang[]).map((l) => (
              <button
                key={l}
                className={l === lang ? 'active' : ''}
                onClick={() => handleLanguageChange(l)}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      {tab === 'sources' && (
        <section className="card">
          <h2>{t.sourcesPageTitle}</h2>
          <p>{t.sourcesPageIntro}</p>
        </section>
      )}

      {tab === 'about' && (
        <section className="card">
          <h2>{t.aboutPageTitle}</h2>
          <p>{t.aboutPageBody}</p>
        </section>
      )}

      {tab === 'assessment' && (
        <main className="grid">
          <section className="left-col">
            <div className="card">
              <div className="vaccine-header">
                <h2>{t.patientTitle}</h2>
                <button
                  type="button"
                  className={listening ? 'secondary-btn' : 'secondary-btn'}
                  style={listening ? { borderColor: '#B42318', color: '#B42318' } : undefined}
                  onClick={handleVoiceToggle}
                  aria-pressed={listening}
                >
                  {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}{' '}
                  {listening ? t.voiceListening : t.voiceInputBtn}
                </button>
              </div>
              {voiceNote && <p className="muted small">“{voiceNote}”</p>}
              <div className="form-grid">
                <label>
                  {t.canton}
                  <select
                    value={patient.canton}
                    onChange={(e) => {
                      const next = { ...patient, canton: e.target.value };
                      setPatient(next);
                      runDecide(next);
                    }}
                  >
                    {CANTONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  {t.birthDate}
                  <input
                    type="date"
                    value={patient.birth_date ?? ''}
                    onChange={(e) => {
                      const next = { ...patient, birth_date: e.target.value || null };
                      setPatient(next);
                    }}
                  />
                </label>

                <label>
                  {t.immunodeficiency}
                  <select
                    value={patient.immunodeficiency ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      const next: Patient = {
                        ...patient,
                        immunodeficiency: val ? (val as Patient['immunodeficiency']) : null,
                      };
                      setPatient(next);
                      runDecide(next);
                    }}
                  >
                    <option value="">{t.unknown}</option>
                    <option value="none">{t.none}</option>
                    <option value="moderate">{t.moderate}</option>
                    <option value="severe">{t.severe}</option>
                  </select>
                </label>

                <label>
                  {t.pregnant}
                  <select
                    value={
                      patient.pregnant === null || patient.pregnant === undefined
                        ? ''
                        : String(patient.pregnant)
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      const next = { ...patient, pregnant: val === '' ? null : val === 'true' };
                      setPatient(next);
                      runDecide(next);
                    }}
                  >
                    <option value="">{t.unknown}</option>
                    <option value="false">{t.no}</option>
                    <option value="true">{t.yes}</option>
                  </select>
                </label>
              </div>
              <button className="primary-btn" onClick={() => runDecide(patient)}>
                {t.decideBtn}
              </button>
            </div>

            <div className="card">
              <h2>{t.bookletTitle}</h2>
              <div className="upload-row">
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleBookletUpload(e.target.files?.[0])}
                />
                <button className="secondary-btn" onClick={() => handleBookletUpload()}>
                  {t.bookletUpload}
                </button>
              </div>
              {bookletPreviewUrl && (
                <img
                  src={bookletPreviewUrl}
                  alt={t.bookletPreviewAlt}
                  style={{ maxWidth: '100%', borderRadius: '6px', marginBottom: '0.75rem' }}
                />
              )}
              {!booklet ? (
                <p className="muted">{t.bookletEmpty}</p>
              ) : (
                <ul className="booklet-list">
                  {booklet.entries.map((entry) => (
                    <li key={entry.id} className={entry.unclear ? 'entry unclear' : 'entry'}>
                      <div className="entry-top">
                        <strong>{entry.section_heading}</strong>
                        <span>
                          {entry.date ?? entry.date_raw}{' '}
                          {!entry.unclear && <span className="badge badge-green">{t.confirmedLabel}</span>}
                        </span>
                      </div>
                      <div className="entry-meta">
                        <span>{entry.product}</span>
                        <span>{Math.round(entry.confidence * 100)}%</span>
                      </div>
                      {entry.unclear && (
                        <div className="unclear-box">
                          <p className="unclear-title">
                            {t.unclearLabel}: {entry.unclear_reason}
                          </p>
                          <div className="alt-buttons">
                            {entry.alternatives.map((alt) => (
                              <button key={alt} onClick={() => confirmBookletDate(entry.id, alt)}>
                                {t.confirmDate}: {alt}
                              </button>
                            ))}
                            <input
                              type="date"
                              aria-label={t.confirmDate}
                              onChange={(e) => {
                                if (e.target.value) confirmBookletDate(entry.id, e.target.value);
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="right-col">
            <div className="card headline-card">
              <p className="headline">{decision.headline}</p>
              <p className="muted small">
                {decision.rules_version} • {decision.disclaimer}
              </p>
            </div>

            {decision.question && (
              <div className="card question-card">
                <h3>{t.decisiveQuestion}</h3>
                <p>{decision.question.text}</p>
                <div className="option-row">
                  {decision.question.options.map((opt) => (
                    <button
                      key={opt.value}
                      className="option-btn"
                      onClick={() => handleQuestionAnswer(decision.question!.field, opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {decision.vaccines.map((v) => {
              const calcOpen = !!openCalc[v.vaccine];
              const srcOpen = !!openSources[v.vaccine];
              const allCitations = [
                ...v.recommended.citations,
                ...v.pharmacy.citations,
                ...v.coverage.today.citations,
              ];
              return (
                <div key={v.vaccine} className="card vaccine-card">
                  <div className="vaccine-header">
                    <h3>{v.label}</h3>
                    <span className={statusColor(v.status)}>{v.status}</span>
                  </div>

                  <div className="verdicts-grid">
                    {[
                      { key: 'rec', label: t.recommended, verdict: v.recommended },
                      { key: 'pharm', label: t.pharmacy, verdict: v.pharmacy },
                      { key: 'cov_today', label: t.coverageToday, verdict: v.coverage.today },
                      { key: 'cov_2027', label: t.coverage2027, verdict: v.coverage.from_2027_01_01 },
                    ].map(({ key, label, verdict }) => (
                      <div key={key} className="verdict-box">
                        <span className="verdict-label">{label}</span>
                        <strong>{verdict.value}</strong>
                        <p>{verdict.reason}</p>
                        {verdict.citations.length > 0 && (
                          <details className="verdict-source">
                            <summary>
                              {t.showSources} ({verdict.citations.length})
                            </summary>
                            {verdict.citations.map((c, idx) => (
                              <div key={idx} className="citation">
                                <div className="citation-meta">
                                  <strong>{c.doc_id}</strong> — {c.title} ({c.version}
                                  {c.page ? `, ${t.pageLabel} ${c.page}` : ''}
                                  {c.section ? `, ${c.section}` : ''})
                                  {c.url && (
                                    <>
                                      {' '}
                                      <a href={c.url} target="_blank" rel="noreferrer">
                                        ↗
                                      </a>
                                    </>
                                  )}
                                </div>
                                <blockquote>“{c.quote}”</blockquote>
                              </div>
                            ))}
                          </details>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="card-actions">
                    <button
                      className="link-btn"
                      onClick={() => setOpenCalc({ ...openCalc, [v.vaccine]: !calcOpen })}
                    >
                      {calcOpen ? t.hideCalc : t.showCalc}
                    </button>
                    <button
                      className="link-btn"
                      onClick={() => setOpenSources({ ...openSources, [v.vaccine]: !srcOpen })}
                    >
                      {srcOpen ? t.hideSources : t.showSources} ({allCitations.length})
                    </button>
                  </div>

                  {calcOpen && (
                    <div className="drawer">
                      {v.calculation.map((step, idx) => (
                        <div key={idx} className="calc-row">
                          <span>{step.step}</span>
                          <strong>{step.value}</strong>
                        </div>
                      ))}
                    </div>
                  )}

                  {srcOpen && (
                    <div className="drawer">
                      {allCitations.map((c, idx) => (
                        <div key={idx} className="citation">
                          <div className="citation-meta">
                            <strong>{c.doc_id}</strong> — {c.title} ({c.version}
                            {c.page ? `, S. ${c.page}` : ''})
                          </div>
                          <blockquote>“{c.quote}”</blockquote>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="card explainer-card">
              <div className="vaccine-header">
                <h3>{t.patientExplainerTitle}</h3>
                <button className="secondary-btn" onClick={() => window.print()}>
                  {t.printExplainer}
                </button>
              </div>
              <p className="muted small">{t.patientExplainerNote}</p>
              <p><strong>{decision.headline}</strong></p>
              <ul>
                {decision.vaccines.map((v) => (
                  <li key={v.vaccine}>
                    <strong>{v.label}:</strong> {v.status.replace(/_/g, ' ')} — {v.recommended.reason}{' '}
                    ({t.pharmacy}: {v.pharmacy.value}; {t.coverageToday}: {v.coverage.today.value})
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </main>
      )}

      <footer className="footer">
        <p>{t.footerDisclaimer}</p>
      </footer>
    </div>
  );
}

export default App;
