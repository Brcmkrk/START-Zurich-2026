import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LanguageSwitcher } from '../components/layout/LanguageSwitcher';
import { setLocale } from '../i18n';

describe('LanguageSwitcher', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await act(() => setLocale('de-CH'));
    window.localStorage.clear();
  });

  it('shows DE / FR / EN with German pressed by default', () => {
    render(<LanguageSwitcher />);
    expect(screen.getByRole('group', { name: 'Sprache' })).toBeInTheDocument();
    const de = screen.getByRole('button', { name: 'Deutsch (DE)' });
    const fr = screen.getByRole('button', { name: 'Français (FR)' });
    const en = screen.getByRole('button', { name: 'English (EN)' });
    expect(de).toHaveAttribute('aria-pressed', 'true');
    expect(fr).toHaveAttribute('aria-pressed', 'false');
    expect(en).toHaveAttribute('aria-pressed', 'false');
    expect(de).toHaveAttribute('lang', 'de-CH');
    expect(fr).toHaveAttribute('lang', 'fr-CH');
    expect(en).toHaveAttribute('lang', 'en-CH');
  });

  it('switches language, updates <html lang> and stores only the language', async () => {
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    render(<LanguageSwitcher />);

    await user.click(screen.getByRole('button', { name: 'Français (FR)' }));
    expect(document.documentElement.lang).toBe('fr-CH');
    expect(screen.getByRole('group', { name: 'Langue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\(FR\)$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /\(DE\)$/ })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: /\(EN\)$/ }));
    expect(document.documentElement.lang).toBe('en-CH');
    expect(screen.getByRole('button', { name: /\(EN\)$/ })).toHaveAttribute('aria-pressed', 'true');

    expect(new Set(setItem.mock.calls.map(([key]) => key))).toEqual(new Set(['vaxguide.language']));
    expect(window.localStorage.getItem('vaxguide.language')).toBe('en-CH');
  });
});
