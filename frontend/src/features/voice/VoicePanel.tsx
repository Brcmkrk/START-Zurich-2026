import { useEffect, useId, useRef, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Mic, Square, X } from 'lucide-react';
import { Alert, Button, Field, Panel, cx, fieldDescribedBy } from '../../components/ui';
import { controlClass } from '../../components/ui/TextInput';
import { ServiceUnavailableError } from '../../lib/api/client';
import { transcribeAudio } from '../../lib/api/voice';
import { API_BASE, assertLocalApiBase } from '../../lib/config';
import { formatIsoDate } from '../../lib/date';
import { DEFAULT_LOCALE, LOCALE_TO_API, isLocale } from '../../i18n';
import type { VoiceFieldValues } from '../assessment/voiceBridge';
import { extractFields, hasFields, type VoiceExtraction } from './extractFields';

type Phase = 'idle' | 'recording' | 'transcribing';
type Problem = 'permission' | 'unavailable' | 'failed' | null;
type VoiceAvailability = 'checking' | 'available' | 'missing';

function canRecord(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

function isPermissionError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    ['NotAllowedError', 'PermissionDeniedError', 'SecurityError', 'NotFoundError', 'NotReadableError'].includes(err.name)
  );
}

/**
 * Voice input (#13): record in memory, turn it into text on the local service, read form facts out of the text and
 * show them. Nothing reaches the form until the pharmacist presses "Apply". The recording is never stored: the
 * chunks live in a ref and are dropped after the request. The text can also be typed, so the panel works without a
 * microphone or without the transcription service.
 */
export function VoicePanel({ onFields }: { onFields: (values: VoiceFieldValues) => void }): JSX.Element | null {
  const { t, i18n } = useTranslation();
  const transcriptId = useId();
  const recordingSupported = canRecord();
  const [availability, setAvailability] = useState<VoiceAvailability>('checking');

  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<Problem>(null);
  const [transcript, setTranscript] = useState('');
  const [proposal, setProposal] = useState<VoiceExtraction | null>(null);
  const [applied, setApplied] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  // Probe GET /api/voice/status (added with backend/navigator/voice.py); fall back to HEAD /api/voice/transcribe.
  useEffect(() => {
    assertLocalApiBase();
    const controller = new AbortController();
    fetch(`${API_BASE}/voice/status`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.ok) {
          const body = (await response.json().catch(() => null)) as { available?: unknown } | null;
          setAvailability(body?.available === true ? 'available' : 'missing');
          return;
        }
        if (response.status === 404 || response.status === 501) {
          const head = await fetch(`${API_BASE}/voice/transcribe`, {
            method: 'HEAD',
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal,
          });
          setAvailability(head.status === 404 || head.status === 501 ? 'missing' : 'available');
          return;
        }
        setAvailability('available');
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // A network failure is not proof that the route is missing; keep the typing fallback available.
        setAvailability('available');
      });
    return () => controller.abort();
  }, []);

  const language = LOCALE_TO_API[isLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE];

  function releaseStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  // On unmount: stop the microphone, drop the audio, cancel a running request.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.stop();
      }
      chunksRef.current = [];
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      abortRef.current?.abort();
    };
  }, []);

  function propose(text: string) {
    setProposal(extractFields(text));
    setApplied(false);
  }

  async function transcribe(audio: Blob) {
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('transcribing');
    try {
      const { text } = await transcribeAudio(audio, language, controller.signal);
      if (!mountedRef.current) return;
      const trimmed = text.trim();
      setTranscript(trimmed);
      if (trimmed) propose(trimmed);
    } catch (err) {
      if (!mountedRef.current || (err instanceof DOMException && err.name === 'AbortError')) return;
      setProblem(err instanceof ServiceUnavailableError ? 'unavailable' : 'failed');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) setPhase('idle');
    }
  }

  async function startRecording() {
    setProblem(null);
    setApplied(false);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setProblem(isPermissionError(err) ? 'permission' : 'failed');
      return;
    }
    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setProblem('failed');
      return;
    }
    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const audio = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      chunksRef.current = [];
      recorderRef.current = null;
      releaseStream();
      if (!mountedRef.current) return;
      if (audio.size === 0) {
        setPhase('idle');
        setProblem('failed');
        return;
      }
      void transcribe(audio);
    };
    recorder.onerror = () => {
      chunksRef.current = [];
      recorderRef.current = null;
      releaseStream();
      if (!mountedRef.current) return;
      setPhase('idle');
      setProblem('failed');
    };
    recorder.start();
    setPhase('recording');
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  function apply() {
    if (!proposal || !hasFields(proposal)) return;
    onFields(proposal.values);
    setProposal(null);
    setApplied(true);
  }

  function discard() {
    setProposal(null);
    setApplied(false);
  }

  const recording = phase === 'recording';
  const busy = phase === 'transcribing';
  const values = proposal?.values;
  const recognised = proposal !== null && hasFields(proposal);

  if (availability !== 'available') return null;

  return (
    <Panel as="section" title={t('voice.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-ink-muted">{t('voice.description')}</p>

        {recordingSupported ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant={recording ? 'danger' : 'secondary'}
              icon={
                recording ? (
                  <Square aria-hidden="true" className="size-5 shrink-0" />
                ) : (
                  <Mic aria-hidden="true" className="size-5 shrink-0" />
                )
              }
              aria-pressed={recording}
              loading={busy}
              onClick={recording ? stopRecording : () => void startRecording()}
            >
              {recording ? t('voice.stop') : busy ? t('voice.transcribing') : t('voice.start')}
            </Button>
            <p role="status" className="text-ink-muted">
              {recording ? t('voice.recording') : busy ? t('voice.transcribing') : ''}
            </p>
          </div>
        ) : (
          <Alert tone="info" live="off">
            {t('voice.unsupported')}
          </Alert>
        )}

        {problem === 'permission' && <Alert tone="warning">{t('voice.permissionDenied')}</Alert>}
        {problem === 'unavailable' && (
          <Alert tone="warning" title={t('voice.unavailableTitle')}>
            {t('voice.unavailableBody')}
          </Alert>
        )}
        {problem === 'failed' && <Alert tone="error">{t('voice.failed')}</Alert>}

        <Field id={transcriptId} label={t('voice.transcriptLabel')} hint={t('voice.transcriptHint')}>
          <textarea
            id={transcriptId}
            rows={3}
            value={transcript}
            disabled={recording || busy}
            aria-describedby={fieldDescribedBy(transcriptId, { hint: true })}
            className={cx(controlClass, 'border-line-strong resize-y')}
            onChange={(event) => {
              setTranscript(event.target.value);
              setProposal(null);
              setApplied(false);
            }}
          />
        </Field>

        <div>
          <Button variant="secondary" disabled={!transcript.trim() || recording || busy} onClick={() => propose(transcript)}>
            {t('voice.extract')}
          </Button>
        </div>

        {proposal && !recognised && (
          <Alert tone="info">{t('voice.nothingRecognised')}</Alert>
        )}

        {proposal && recognised && values && (
          <div className="rounded-md border border-line-strong bg-page p-4">
            <h3 className="text-lg font-semibold leading-tight text-ink">{t('voice.recognisedTitle')}</h3>
            <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {values.canton && (
                <>
                  <dt className="font-semibold text-ink">{t('patient.canton.label')}</dt>
                  <dd className="text-ink">
                    {t(`cantons.${values.canton}`, { defaultValue: values.canton })} ({values.canton})
                  </dd>
                </>
              )}
              {values.birthDate && (
                <>
                  <dt className="font-semibold text-ink">{t('patient.birthDate.label')}</dt>
                  <dd className="text-ink">{formatIsoDate(values.birthDate, i18n.language)}</dd>
                </>
              )}
              {values.ageYears && (
                <>
                  <dt className="font-semibold text-ink">{t('patient.ageYears.label')}</dt>
                  <dd className="text-ink">{values.ageYears}</dd>
                </>
              )}
              {values.pregnant && (
                <>
                  <dt className="font-semibold text-ink">{t('patient.pregnant.legend')}</dt>
                  <dd className="text-ink">{t(`common.${values.pregnant}`)}</dd>
                </>
              )}
              {values.immunodeficiency && (
                <>
                  <dt className="font-semibold text-ink">{t('patient.immunodeficiency.legend')}</dt>
                  <dd className="text-ink">{t(`patient.immunodeficiency.${values.immunodeficiency}`)}</dd>
                </>
              )}
              {values.vaccines && values.vaccines.length > 0 && (
                <>
                  <dt className="font-semibold text-ink">{t('patient.vaccines.legend')}</dt>
                  <dd className="text-ink">
                    <ul className="list-disc pl-5">
                      {values.vaccines.map((id) => (
                        <li key={id}>{t(`vaccines.${id}`, { defaultValue: id })}</li>
                      ))}
                    </ul>
                  </dd>
                </>
              )}
            </dl>
            {proposal.immunodeficiencyMentioned && (
              <div className="mt-3">
                <Alert tone="warning" live="off">
                  {t('voice.immunoMentioned')}
                </Alert>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" icon={<Check aria-hidden="true" className="size-5 shrink-0" />} onClick={apply}>
                {t('voice.apply')}
              </Button>
              <Button variant="ghost" icon={<X aria-hidden="true" className="size-5 shrink-0" />} onClick={discard}>
                {t('voice.discard')}
              </Button>
            </div>
          </div>
        )}

        {proposal && !recognised && proposal.immunodeficiencyMentioned && (
          <Alert tone="warning" live="off">
            {t('voice.immunoMentioned')}
          </Alert>
        )}

        {applied && <Alert tone="success">{t('voice.applied')}</Alert>}

        <p className="text-[15px] leading-snug text-ink-muted">{t('voice.privacy')}</p>
      </div>
    </Panel>
  );
}
