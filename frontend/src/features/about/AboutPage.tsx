import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/ui';
import { viewHeadingId } from '../../app/views';
import { READER_CONTEXT } from '../../lib/config';

const SECTIONS = [
  { title: 'about.prototypeTitle', body: 'about.prototype' },
  { title: 'about.privacyTitle', body: 'about.privacy' },
  { title: 'about.rulesTitle', body: 'about.rules' },
  { title: 'about.translationsTitle', body: 'about.translations' },
] as const;

/** What VaxGuide CH is, what it stores, where the rules live and what the translations are not. */
export function AboutPage(): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1
          id={viewHeadingId('about')}
          tabIndex={-1}
          className="text-3xl font-semibold leading-tight text-ink focus:outline-none"
        >
          {t('about.title')}
        </h1>
        <p className="text-ink">{t('about.purpose')}</p>
      </header>
      {SECTIONS.map((s) => (
        <Panel key={s.title} as="section" title={t(s.title)}>
          <p className="text-ink">{t(s.body, READER_CONTEXT)}</p>
        </Panel>
      ))}
    </div>
  );
}
