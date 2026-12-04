import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CantonCombobox } from '../features/assessment/CantonCombobox';
import type { CantonCode } from '../lib/config';
import { setLocale } from '../i18n';

function Harness({ initial = '' as CantonCode | '' }) {
  const [value, setValue] = useState<CantonCode | ''>(initial);
  return (
    <>
      <label htmlFor="canton">Canton</label>
      <CantonCombobox id="canton" value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
    </>
  );
}

describe('CantonCombobox', () => {
  afterEach(async () => {
    await act(() => setLocale('de-CH'));
  });

  it('starts empty: no canton is preselected', () => {
    render(<Harness />);
    expect(screen.getByRole('combobox', { name: 'Canton' })).toHaveValue('');
    expect(screen.getByTestId('value')).toHaveTextContent('');
  });

  it('finds a canton by its French name while the interface is German, and keeps the code', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByRole('combobox', { name: 'Canton' });
    await user.type(box, 'Genève');
    expect(box).toHaveAttribute('aria-expanded', 'true');
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveTextContent('GE');
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('GE');
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('finds a canton by its code and works with arrow keys', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByRole('combobox', { name: 'Canton' });
    await user.type(box, 'zh');
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('ZH');
    expect(box.getAttribute('aria-activedescendant')).toMatch(/ZH$/);
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('ZH');

    // Open with ArrowDown, move, pick.
    await user.clear(box);
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(screen.getByTestId('value')).not.toHaveTextContent('ZH');
    expect(screen.getByTestId('value').textContent).toMatch(/^[A-Z]{2}$/);
  });

  it('Escape closes without changing the value; typed text that was not picked is not a choice', async () => {
    const user = userEvent.setup();
    render(<Harness initial="BE" />);
    const box = screen.getByRole('combobox', { name: 'Canton' });
    await user.type(box, 'Vaud');
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('value')).toHaveTextContent('BE');
    await user.type(box, 'Wal');
    await user.tab();
    expect(screen.getByTestId('value')).toHaveTextContent('BE');
  });

  it('shows the names in the interface language', async () => {
    render(<Harness initial="GE" />);
    expect(screen.getByRole('combobox', { name: 'Canton' })).toHaveValue('Genf (GE)');
    await act(() => setLocale('fr-CH'));
    expect(screen.getByRole('combobox', { name: 'Canton' })).toHaveValue('Genève (GE)');
  });

  it('says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByRole('combobox', { name: 'Canton' }), 'xyz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText(/Kein Kanton gefunden/)).toBeInTheDocument();
  });
});
