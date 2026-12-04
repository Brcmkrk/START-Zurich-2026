import { afterEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCE_KEYS, readPreference, writePreference, type PreferenceKey } from '../lib/security/preferences';

describe('preference storage allow-list', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('allows only the interface language', () => {
    expect([...PREFERENCE_KEYS]).toEqual(['vaxguide.language']);
  });

  it('stores and reads the language', () => {
    writePreference('vaxguide.language', 'fr-CH');
    expect(window.localStorage.getItem('vaxguide.language')).toBe('fr-CH');
    expect(readPreference('vaxguide.language')).toBe('fr-CH');
  });

  it('refuses any other key, so patient data can never be persisted by accident', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    for (const key of ['patient', 'vaxguide.assessment', 'canton', 'birthDate', 'result']) {
      expect(() => writePreference(key as PreferenceKey, 'x')).toThrow();
      expect(readPreference(key as PreferenceKey)).toBeNull();
    }
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
  });

  it('keeps working when storage throws (private mode, blocked storage)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => writePreference('vaxguide.language', 'en-CH')).not.toThrow();
    expect(readPreference('vaxguide.language')).toBeNull();
  });
});
