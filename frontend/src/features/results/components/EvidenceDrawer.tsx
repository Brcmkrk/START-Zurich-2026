import { useEffect, useId, useRef, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import type { EvidenceRef } from '../types';
import { EvidenceList } from './EvidenceList';

export interface EvidenceDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The drawer heading, e.g. "Quellen anzeigen" plus the vaccine. */
  title: string;
  /** The conclusion these sources support, e.g. "Impfbefugnis in der Apotheke: In diesem Kanton nicht erlaubt". */
  dimensionLabel: string;
  evidence: EvidenceRef[];
}

/**
 * The sources behind one conclusion, in a side drawer on the native <dialog> element: showModal() traps focus and
 * makes the page inert, Esc closes it (through onClose) and focus goes back to the button that opened it. Right-hand
 * panel on wide screens, full width on phones. The header names the conclusion the passages support.
 */
export function EvidenceDrawer({ open, onClose, title, dimensionLabel, evidence }: EvidenceDrawerProps): JSX.Element {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const supportsId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', ''); // Environments without <dialog> support (older jsdom).
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    if (!open && openerRef.current) {
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener.isConnected) opener.focus();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={supportsId}
      onCancel={(e) => {
        // Esc: keep React in control of `open`.
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> element itself.
        if (e.target === e.currentTarget) onClose();
      }}
      className="my-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-none border-0 border-line bg-surface p-0 text-ink shadow-sm backdrop:bg-ink/50 sm:max-w-xl sm:border-l"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold leading-tight">
              {title}
            </h2>
            <p id={supportsId} className="mt-1 leading-snug text-ink">
              {t('evidence.supports', { conclusion: dimensionLabel })}
            </p>
            {evidence.length > 0 && (
              <p className="mt-0.5 text-[15px] leading-snug text-ink-muted">
                {t('evidence.count', { count: evidence.length })}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="-mr-2 -mt-2 inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-page hover:text-ink"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {open && <EvidenceList evidence={evidence} showSupports={false} headingLevel={3} />}
        </div>
      </div>
    </dialog>
  );
}
