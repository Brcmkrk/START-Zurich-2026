import { VACCINE_IDS } from '../../types/api';
import type { ApiLang, DecideRequest, Decision, VaccineId } from '../../types/api';
import type { AssessmentInputSummary, AssessmentResult, SourceCatalogue } from '../../features/results/types';
import { RECORDING } from '../../features/replay/replay';
import { toAssessmentResult } from './adapters';
import { parseDecision } from './schemas';

/**
 * Development demo adapter. It returns decisions the real engine produced earlier (features/results/fixtures/recorded,
 * see its README, and the offline replay recording), never invented ones, and every result from it has demo = true
 * so the UI shows the demonstration badge.
 *
 * It runs only
 *  - when the pharmacist explicitly chooses the demonstration (the replay toggle): trigger 'explicit', or
 *  - in a development build started with VITE_DEMO_MODE=true: trigger 'env'.
 * It never runs because a real request failed, and a production build never enables it from the environment
 * (fail-closed: when in doubt, it throws DemoUnavailableError instead of answering).
 *
 * The recordings are loaded lazily (separate chunks), so they are not part of the main bundle.
 */

export class DemoUnavailableError extends Error {
  constructor() {
    super('The demonstration data is not available here.');
    this.name = 'DemoUnavailableError';
  }
}

export type DemoTrigger = 'explicit' | 'env';

export interface DemoScenario {
  /** File stem, e.g. "tbe-2008" (or the replay recording's id). */
  id: string;
  language: ApiLang;
  request: DecideRequest;
  decision: Decision;
}

interface DemoEnv {
  DEV?: boolean;
  PROD?: boolean;
  VITE_DEMO_MODE?: string;
}

/** true only in a development build with VITE_DEMO_MODE exactly "true". A production build is always false. */
export function demoModeFromEnv(env: DemoEnv = import.meta.env as DemoEnv): boolean {
  return env.PROD !== true && env.DEV === true && env.VITE_DEMO_MODE === 'true';
}

export function demoAllowed(trigger: DemoTrigger, env: DemoEnv = import.meta.env as DemoEnv): boolean {
  return trigger === 'explicit' || demoModeFromEnv(env);
}

const decisionFiles = import.meta.glob<unknown>('../../features/results/fixtures/recorded/*.decision.json', { import: 'default' });
const requestFiles = import.meta.glob<unknown>('../../features/results/fixtures/recorded/*.request.json', { import: 'default' });

/** "<dir>/tbe-2008.de.decision.json" -> { id: "tbe-2008", language: "de" }. */
function decisionName(path: string): { id: string; language: ApiLang } | null {
  const m = /\/([a-z0-9-]+)\.(de|fr|en)\.decision\.json$/.exec(path);
  return m ? { id: m[1] as string, language: m[2] as ApiLang } : null;
}

/** The request file for a decision: "<id>.<lang>.request.json" for fr and en, else "<id>.request.json". */
function requestPath(dir: string, id: string, language: ApiLang): string | null {
  const own = `${dir}/${id}.${language}.request.json`;
  if (requestFiles[own]) return own;
  const plain = `${dir}/${id}.request.json`;
  return requestFiles[plain] ? plain : null;
}

let cache: Promise<DemoScenario[]> | null = null;

/** Every recorded scenario that validates against the contract; a file that does not is left out. */
export function loadDemoScenarios(): Promise<DemoScenario[]> {
  cache ??= (async () => {
    const out: DemoScenario[] = [];
    for (const [path, load] of Object.entries(decisionFiles)) {
      const name = decisionName(path);
      if (!name) continue;
      const dir = path.slice(0, path.lastIndexOf('/'));
      const reqPath = requestPath(dir, name.id, name.language);
      const loadRequest = reqPath ? requestFiles[reqPath] : undefined;
      if (!loadRequest) continue;
      try {
        const [decisionJson, requestJson] = await Promise.all([load(), loadRequest()]);
        out.push({ ...name, decision: parseDecision(decisionJson), request: requestJson as DecideRequest });
      } catch {
        // Not in the contract's shape: never shown.
      }
    }
    return out.sort((a, b) => a.id.localeCompare(b.id) || a.language.localeCompare(b.language));
  })();
  return cache;
}

/** The offline replay recording (#23) as a scenario. */
export function replayScenario(): DemoScenario {
  return {
    id: RECORDING.id,
    language: RECORDING.decision.language,
    request: RECORDING.request,
    decision: parseDecision(RECORDING.decision),
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function vaccineSet(vaccines: readonly VaccineId[] | undefined): string {
  return [...(vaccines ?? VACCINE_IDS)].sort().join(',');
}

/**
 * The recorded scenario sent with exactly these facts (patient and vaccines), preferring the request's language.
 * Null when none was recorded for them: the caller then shows the replay recording, labelled as such.
 */
export function matchScenario(scenarios: readonly DemoScenario[], request: DecideRequest): DemoScenario | null {
  const patient = canonical(request.patient);
  const vaccines = vaccineSet(request.vaccines);
  const same = scenarios.filter((s) => canonical(s.request.patient) === patient && vaccineSet(s.request.vaccines) === vaccines);
  return same.find((s) => s.language === (request.language ?? 'de')) ?? same.find((s) => s.language === 'de') ?? same[0] ?? null;
}

/**
 * Demo counterpart of postAssessment. Answers with the recorded scenario for these facts, or the replay recording.
 * Throws DemoUnavailableError when the trigger is not allowed, and an AbortError when `signal` is aborted.
 */
export async function postDemoAssessment(
  request: DecideRequest,
  options: { trigger: DemoTrigger; signal?: AbortSignal; env?: DemoEnv },
): Promise<DemoScenario> {
  if (!demoAllowed(options.trigger, options.env)) throw new DemoUnavailableError();
  if (options.signal?.aborted) throw new DOMException('The request was aborted.', 'AbortError');
  const scenarios = await loadDemoScenarios();
  if (options.signal?.aborted) throw new DOMException('The request was aborted.', 'AbortError');
  return matchScenario(scenarios, request) ?? replayScenario();
}

/** What the result header shows for a recorded scenario: the facts of its own request, not the form's. */
export function inputSummaryFromRequest(request: DecideRequest, decision: Decision): AssessmentInputSummary {
  return {
    assessmentDate: request.today ?? decision.today,
    canton: request.patient.canton,
    ageYears: request.patient.age_years ?? null,
    birthDate: request.patient.birth_date ?? null,
  };
}

/** A recorded scenario as a view model, always marked demo = true. */
export function demoAssessmentResult(scenario: DemoScenario, catalogue: SourceCatalogue, evaluatedAt?: string): AssessmentResult {
  return toAssessmentResult(scenario.decision, {
    requested: scenario.request.vaccines ?? [...VACCINE_IDS],
    catalogue,
    input: inputSummaryFromRequest(scenario.request, scenario.decision),
    demo: true,
    ...(evaluatedAt ? { evaluatedAt } : {}),
  });
}
