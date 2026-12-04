import { useCallback, useMemo } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import type { RecordDraft, VerificationStatus } from '../assessment/model';
import type { AssessmentFormValues } from '../assessment/schema';

export interface RemovedRecord {
  record: RecordDraft;
  index: number;
}

export interface RecordsApi {
  /** The current records, in form order. */
  records: RecordDraft[];
  add(record: RecordDraft): void;
  /** Replaces the record with this id (a patch object or a function of the current record). */
  update(id: string, patch: Partial<RecordDraft> | ((current: RecordDraft) => RecordDraft)): void;
  /** Removes the record and returns what is needed to undo it. */
  remove(id: string): RemovedRecord | null;
  /** Puts a removed record back at its old position (or at the end if the list got shorter). */
  restore(removed: RemovedRecord): void;
  /** Marks records as verified by the pharmacist. */
  confirm(ids: readonly string[]): void;
  setStatus(id: string, status: VerificationStatus): void;
}

/**
 * Reads and writes the form's `records` list by record id. Several tables may show the same list at once (manual
 * entry in section 1, review in section 2), so there is no useFieldArray here: one array, written with setValue,
 * read with useWatch, rows found by temporary_record_id, never by position.
 */
export function useRecords(): RecordsApi {
  const { control, getValues, setValue, formState } = useFormContext<AssessmentFormValues>();
  const watched = useWatch({ control, name: 'records' }) as RecordDraft[] | undefined;
  const records = useMemo(() => watched ?? [], [watched]);
  const isSubmitted = formState.isSubmitted;

  const current = useCallback((): RecordDraft[] => getValues('records') ?? [], [getValues]);
  const write = useCallback(
    (next: RecordDraft[]) => setValue('records', next, { shouldDirty: true, shouldValidate: isSubmitted }),
    [setValue, isSubmitted],
  );

  const update = useCallback<RecordsApi['update']>(
    (id, patch) => {
      write(
        current().map((r) =>
          r.temporary_record_id !== id ? r : typeof patch === 'function' ? patch(r) : { ...r, ...patch },
        ),
      );
    },
    [current, write],
  );

  return useMemo<RecordsApi>(
    () => ({
      records,
      add: (record) => write([...current(), record]),
      update,
      remove: (id) => {
        const list = current();
        const index = list.findIndex((r) => r.temporary_record_id === id);
        if (index < 0) return null;
        const record = list[index]!;
        write(list.filter((r) => r.temporary_record_id !== id));
        return { record, index };
      },
      restore: ({ record, index }) => {
        const list = current().filter((r) => r.temporary_record_id !== record.temporary_record_id);
        const at = Math.min(index, list.length);
        write([...list.slice(0, at), record, ...list.slice(at)]);
      },
      confirm: (ids) => {
        const set = new Set(ids);
        write(
          current().map((r) =>
            set.has(r.temporary_record_id)
              ? { ...r, verification_status: 'verified', meta: { ...r.meta, human_confirmed: true } }
              : r,
          ),
        );
      },
      setStatus: (id, status) => update(id, { verification_status: status }),
    }),
    [records, current, write, update],
  );
}
