import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { emptyAssessment } from '../../assessment/schema';
import type { AssessmentControls } from '../../assessment/controls';
import type { AssessmentResult } from '../types';
import { LiveFlipControl } from './LiveFlipControl';

const result = {
  input: { ageYears: 55, canton: 'ZH' },
} as AssessmentResult;

function controls(): AssessmentControls {
  const values = emptyAssessment();
  values.ageYears = '55';
  values.canton = 'ZH';
  values.safety.pregnancy = 'unknown';
  values.safety.immunodeficiency = 'unknown';
  return { getValues: () => values, patch: vi.fn(), resubmit: vi.fn() };
}

describe('LiveFlipControl', () => {
  it('patches the existing form and resubmits when the presenter picks an age', async () => {
    const user = userEvent.setup();
    const form = controls();
    const onBeforeFlip = vi.fn();
    render(<LiveFlipControl result={result} controls={form} disabled={false} onBeforeFlip={onBeforeFlip} />);

    await user.click(screen.getByRole('button', { name: '65' }));

    expect(onBeforeFlip).toHaveBeenCalledWith(result);
    expect(form.patch).toHaveBeenCalledWith({ ageYears: '65', birthDate: '' });
    expect(form.resubmit).toHaveBeenCalledOnce();
  });
});
