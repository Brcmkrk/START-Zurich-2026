import type { TFunction } from 'i18next';
import type { Tone } from '../../components/ui';
import type { Decision, VaccineStatus } from '../../types/api';

/**
 * Presentation only: maps the engine's codes to a colour tone and a label. No medical meaning is added here;
 * the code itself always comes from the engine and is always shown as text, never by colour alone.
 */

export function statusTone(status: VaccineStatus | string): Tone {
  switch (status) {
    case 'due_now':
    case 'booster_due':
    case 'catch_up':
      return 'success';
    case 'doctor_needed':
      return 'error';
    case 'info_missing':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function verdictTone(value: string): Tone {
  switch (value) {
    case 'recommended':
    case 'allowed':
    case 'covered_pharmacy':
    case 'same_visit_ok':
      return 'success';
    case 'doctor_needed':
      return 'error';
    case 'needs_info':
      return 'warning';
    case 'optional_on_request':
    case 'followup_doses_only':
    case 'covered_with_medical_order':
    case 'due_later':
      return 'info';
    default:
      return 'neutral';
  }
}

/** Label for an engine code; an unknown code is shown as it is, never hidden. */
export function statusLabel(t: TFunction, status: string): string {
  return t(`status.${status}`, { defaultValue: status });
}

export function verdictLabel(t: TFunction, value: string): string {
  return t(`verdictValue.${value}`, { defaultValue: value });
}

/** The vaccine name: the engine's label if it sent one, else the UI dictionary, else the id. */
export function vaccineName(t: TFunction, decision: Decision | null, id: string): string {
  const fromEngine = decision?.vaccines.find((v) => v.vaccine === id)?.label;
  return fromEngine ?? t(`vaccines.${id}`, { defaultValue: id });
}

const VERDICT_PATH_KEYS: Record<string, string> = {
  recommended: 'results.recommended',
  pharmacy: 'results.pharmacy',
  'coverage.today': 'results.coverageToday',
  'coverage.from_2027_01_01': 'results.coverage2027',
  status: 'results.statusLabel',
};

/** Turns a `changes` entry such as "herpes_zoster.coverage.today" into "Herpes zoster …: Grundversicherung (OKP) heute". */
export function changeLabel(t: TFunction, decision: Decision | null, path: string): string {
  const dot = path.indexOf('.');
  if (dot < 0) return path;
  const vaccine = path.slice(0, dot);
  const rest = path.slice(dot + 1);
  const key = VERDICT_PATH_KEYS[rest];
  return `${vaccineName(t, decision, vaccine)}: ${key ? t(key) : rest}`;
}

/** A DOM-safe id fragment. */
export function idPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-');
}
