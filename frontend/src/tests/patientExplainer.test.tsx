import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n, { setLocale } from '../i18n';
import { PatientExplainer } from '../features/patient-export/PatientExplainer';
import { formatIsoDate } from '../lib/date';
import { BRAND_IN_ENGINE_TEXT, mixedResult } from './patientExplanationFixture';

afterEach(async () => {
  await act(() => setLocale('de-CH'));
});

async function openSheet() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Patienteninformation anzeigen' }));
  return { user, sheet: screen.getByTestId('patient-sheet') };
}

describe('PatientExplainer', () => {
  it('opens as a separate panel in larger type, built from the templates and never from engine text', async () => {
    render(<PatientExplainer result={mixedResult()} stale={false} demo={false} />);
    expect(screen.queryByTestId('patient-sheet')).not.toBeInTheDocument();

    const { sheet } = await openSheet();
    expect(screen.getByRole('button', { name: 'Zurück zur Fachansicht' })).toHaveAttribute('aria-expanded', 'true');
    expect(sheet).toHaveAttribute('lang', 'de-CH');
    expect(sheet.className).toContain('text-lg');
    expect(within(sheet).getByRole('heading', { level: 4, name: /Herpes zoster/ })).toBeInTheDocument();
    expect(sheet).toHaveTextContent('Auffrischimpfung fällig.');
    expect(sheet).toHaveTextContent('Angaben fehlen.');
    expect(sheet).toHaveTextContent('Nicht beurteilt');
    expect(sheet).toHaveTextContent('Die Kostenübernahme ist nicht garantiert');
    expect(sheet.textContent).not.toContain(BRAND_IN_ENGINE_TEXT);
  });

  it('switches only the patient wording: the interface language, values and dates stay as they are', async () => {
    const r = mixedResult();
    render(<PatientExplainer result={r} stale={false} demo={false} />);
    const { user, sheet } = await openSheet();
    const articlesBefore = within(sheet).getAllByRole('article').length;
    expect(sheet).toHaveTextContent(formatIsoDate('2027-03-01', 'de-CH', 'long'));

    await user.click(screen.getByRole('radio', { name: 'Français' }));

    const frSheet = screen.getByTestId('patient-sheet');
    expect(frSheet).toHaveAttribute('lang', 'fr-CH');
    expect(frSheet).toHaveTextContent('Informations destinées aux patients');
    expect(frSheet).toHaveTextContent('Rappel nécessaire.');
    expect(frSheet).toHaveTextContent(formatIsoDate('2027-03-01', 'fr-CH', 'long'));
    expect(frSheet).toHaveTextContent(formatIsoDate(r.assessment_date, 'fr-CH', 'long'));
    expect(frSheet).not.toHaveTextContent('Auffrischimpfung');
    expect(within(frSheet).getAllByRole('article')).toHaveLength(articlesBefore);

    // The interface stays German.
    expect(i18n.language).toBe('de-CH');
    expect(screen.getByRole('heading', { level: 2, name: 'Information für Patientinnen und Patienten' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zurück zur Fachansicht' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Sprache der Patienteninformation' })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'English' }));
    expect(screen.getByTestId('patient-sheet')).toHaveTextContent('Booster due.');
    expect(i18n.language).toBe('de-CH');
  });

  it('keeps the patient language when the interface language changes', async () => {
    render(<PatientExplainer result={mixedResult()} stale={false} demo={false} />);
    const { user } = await openSheet();
    await user.click(screen.getByRole('radio', { name: 'English' }));
    await act(() => setLocale('fr-CH'));
    expect(screen.getByRole('button', { name: 'Retour à la vue professionnelle' })).toBeInTheDocument();
    expect(screen.getByTestId('patient-sheet')).toHaveAttribute('lang', 'en-CH');
    expect(screen.getByTestId('patient-sheet')).toHaveTextContent('Booster due.');
  });

  it('is disabled with a note while the result is stale, and hides an open sheet', async () => {
    const r = mixedResult();
    const { rerender } = render(<PatientExplainer result={r} stale={false} demo={false} />);
    await openSheet();
    rerender(<PatientExplainer result={r} stale demo={false} />);

    const toggle = screen.getByRole('button', { name: 'Patienteninformation anzeigen' });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleDescription(/seit der letzten Beurteilung geändert/);
    expect(screen.queryByTestId('patient-sheet')).not.toBeInTheDocument();
  });

  it('is disabled until there is a result', () => {
    render(<PatientExplainer result={null} stale={false} demo={false} />);
    const toggle = screen.getByRole('button', { name: 'Patienteninformation anzeigen' });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(/sobald eine Beurteilung vorliegt/);
  });

  it('shows an incomplete result with a partial note instead of hiding it', async () => {
    render(<PatientExplainer result={mixedResult({ completeness: 'incomplete' })} stale={false} demo={false} />);
    const { sheet } = await openSheet();
    expect(sheet).toHaveTextContent('Noch nicht alle Fragen sind geklärt.');
  });

  it('reserves PDF export and QR code as disabled buttons and labels demo data in the patient language', async () => {
    render(<PatientExplainer result={mixedResult()} stale={false} demo />);
    const { user } = await openSheet();
    const pdf = screen.getByRole('button', { name: 'PDF exportieren' });
    const qr = screen.getByRole('button', { name: 'QR-Code anzeigen' });
    expect(pdf).toBeDisabled();
    expect(qr).toBeDisabled();
    expect(pdf).toHaveAccessibleDescription(/späteren Schritt/);
    expect(qr).toHaveAccessibleDescription(/späteren Schritt/);
    expect(screen.getByRole('button', { name: 'Drucken' })).toBeEnabled();

    await user.click(screen.getByRole('radio', { name: 'Français' }));
    expect(screen.getByTestId('patient-sheet')).toHaveTextContent('Démonstration avec des données synthétiques.');
  });
});
