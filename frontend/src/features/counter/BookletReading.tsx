import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BookletState } from './model';
import { COUNTER_NS } from './strings';

/**
 * The reading card: the photo being read, with a scan line moving over it, the photos of the batch (done, now, next),
 * the seconds since the read began and one sentence on what the reader does. It shows only what is known: the local
 * reader answers once per photo, so there is no made-up percentage. The pictures are object URLs of the chosen files,
 * made here and revoked when the card goes; nothing is stored or sent. Without motion (prefers-reduced-motion) the
 * scan line stands still.
 */
export function BookletReading({ booklet }: { booklet: BookletState }) {
  const { t } = useTranslation(COUNTER_NS);
  const p = booklet.progress;
  const files = p?.files;
  // made in the effect (not during render), so a double-run effect never shows a revoked URL
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    if (!files?.length || typeof URL.createObjectURL !== 'function') {
      setUrls([]);
      return;
    }
    const made = files.map((f) => URL.createObjectURL(f));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL?.(u));
  }, [files]);

  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!booklet.reading) return;
    const start = Date.now();
    setSeconds(0);
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [booklet.reading]);

  if (!booklet.reading || !p || !urls.length) return null;
  const now = Math.min(p.done, urls.length - 1);
  return (
    <div className="cx-reading" data-testid="booklet-reading">
      <div className="cx-reading-scan">
        <img src={urls[now]} alt="" />
        <span className="cx-reading-beam" aria-hidden="true" />
      </div>
      <div className="cx-reading-side">
        {urls.length > 1 ? (
          <ol className="cx-reading-strip" aria-hidden="true">
            {urls.map((u, i) => (
              <li key={u} data-state={i < p.done ? 'done' : i === now ? 'now' : 'next'}>
                <img src={u} alt="" />
              </li>
            ))}
          </ol>
        ) : null}
        <p className="cx-reading-time" aria-hidden="true">
          {t('readingElapsed', { seconds })}
        </p>
        <p className="cx-reading-what">{t('readingWhat')}</p>
      </div>
    </div>
  );
}
