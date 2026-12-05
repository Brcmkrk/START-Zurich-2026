import type { JSX } from 'react';
import type { EvidenceRef } from '../types';
import { EvidenceItem } from './EvidenceItem';
import { MissingEvidenceNotice } from './MissingEvidenceNotice';

export interface EvidenceListProps {
  evidence: EvidenceRef[];
  showSupports?: boolean;
  headingLevel?: 3 | 4 | 5;
}

/** The references behind one conclusion, in the order the assessment service supplied them. */
export function EvidenceList({ evidence, showSupports = true, headingLevel = 3 }: EvidenceListProps): JSX.Element {
  if (evidence.length === 0) return <MissingEvidenceNotice />;
  return (
    <ul className="flex flex-col gap-3">
      {evidence.map((e) => (
        <li key={e.key}>
          <EvidenceItem evidence={e} showSupports={showSupports} headingLevel={headingLevel} />
        </li>
      ))}
    </ul>
  );
}
