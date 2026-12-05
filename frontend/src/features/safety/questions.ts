import {
  ANSWER_VALUES,
  ESSENTIAL_SAFETY_QUESTIONS,
  SAFETY_QUESTION_IDS,
  type DynamicQuestion,
  type SafetyQuestionId,
} from '../assessment/model';

/**
 * The health and safety questions the frontend can ask, as dynamic questions. This is a list of questions, not a
 * rule set: nothing here decides whether a question matters. Five essential ones are asked up front; the others
 * appear when the assessment service asks for them or when the pharmacist opens "More questions".
 *
 * Text keys: safety.q.<id> (the question), safety.short.<id> (a short name for summaries),
 * safety.options.<id>.<value> (choices of single-choice questions), safety.answer.<value> (yes / no / unknown).
 */

const YES_NO_UNKNOWN = ANSWER_VALUES.map((value) => ({ value, translation_key: `safety.answer.${value}` }));

/** Wound today, as the contract's `injury` values (none | clean_minor | other_wound) plus an explicit unknown. */
export const WOUND_OPTIONS = ['none', 'clean_minor', 'other_wound', 'unknown'] as const;

function yesNoUnknown(id: SafetyQuestionId): DynamicQuestion {
  return {
    question_id: id,
    translation_key: `safety.q.${id}`,
    input_type: 'yes_no_unknown',
    available_options: YES_NO_UNKNOWN,
    required: ESSENTIAL_SAFETY_QUESTIONS.includes(id),
    reason_key: null,
  };
}

export const SAFETY_QUESTIONS: Record<SafetyQuestionId, DynamicQuestion> = Object.fromEntries(
  SAFETY_QUESTION_IDS.map((id): [SafetyQuestionId, DynamicQuestion] => {
    if (id === 'wound_tetanus') {
      return [
        id,
        {
          question_id: id,
          translation_key: `safety.q.${id}`,
          input_type: 'single_choice',
          available_options: WOUND_OPTIONS.map((value) => ({ value, translation_key: `safety.options.${id}.${value}` })),
          required: false,
          reason_key: null,
        },
      ];
    }
    return [id, yesNoUnknown(id)];
  }),
) as Record<SafetyQuestionId, DynamicQuestion>;

/** Questions shown behind "More questions" (everything that is not essential). */
export const ADDITIONAL_SAFETY_QUESTIONS: readonly SafetyQuestionId[] = SAFETY_QUESTION_IDS.filter(
  (id) => !ESSENTIAL_SAFETY_QUESTIONS.includes(id),
);

export function isSafetyQuestionId(value: string): value is SafetyQuestionId {
  return (SAFETY_QUESTION_IDS as readonly string[]).includes(value);
}
