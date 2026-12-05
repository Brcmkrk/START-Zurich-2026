import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { COUNTER_NS } from './strings';

/** Pneumococcal vaccine types as the plan names them (D01 1.5 d): the type, not the vaccine, decides the verdict. */
const PCV_TYPES = ['PCV13', 'PCV15', 'PCV20', 'PCV21', 'PPV23'];

/**
 * The product as written in the booklet. For pneumococcal vaccines the type decides (a PCV20 dose completes the
 * recommendation, a PCV13 dose does not), so the field offers the plan's type names and says why it matters.
 */
export function ProductField({
  vaccine,
  value,
  fromSecondRead = false,
  disabled = false,
  onChange,
}: {
  vaccine: string;
  value: string;
  /** The value was taken from the reader's second read: the pharmacist compares it with the photo. */
  fromSecondRead?: boolean;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const id = useId();
  const listId = useId();
  const hintId = useId();
  const pcv = vaccine === 'pneumococcal';
  const hint = [pcv ? t('productPcvHint') : '', fromSecondRead && value ? t('productFromSecondRead') : '']
    .filter(Boolean)
    .join(' ');
  return (
    <>
      <label htmlFor={id}>{t('formProduct')}</label>
      <input
        id={id}
        className="cx-input"
        type="text"
        autoComplete="off"
        list={pcv ? listId : undefined}
        value={value}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {pcv ? (
        <datalist id={listId}>
          {PCV_TYPES.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      ) : null}
      {hint ? (
        <p id={hintId} className="cx-doseform-hint">
          {hint}
        </p>
      ) : null}
    </>
  );
}
