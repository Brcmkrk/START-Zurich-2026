import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import '../i18n';

// jsdom has no layout engine: the scroll calls the app makes after navigation are no-ops here.
window.scrollTo = (() => {}) as typeof window.scrollTo;
Element.prototype.scrollIntoView = () => {};

if (typeof window.localStorage === 'undefined' || typeof window.localStorage.getItem !== 'function') {
  const store = new Map<string, string>();
  const proto = typeof Storage !== 'undefined' ? Storage.prototype : {};
  const mockStorage = Object.create(proto) as Record<string, string>;
  Object.defineProperties(proto, {
    length: { configurable: true, get: () => store.size },
    clear: {
      configurable: true,
      writable: true,
      value: () => {
        for (const k of store.keys()) delete mockStorage[k];
        store.clear();
      },
    },
    getItem: { configurable: true, writable: true, value: (key: string) => store.get(key) ?? null },
    key: { configurable: true, writable: true, value: (index: number) => Array.from(store.keys())[index] ?? null },
    removeItem: {
      configurable: true,
      writable: true,
      value: (key: string) => {
        store.delete(key);
        delete mockStorage[key];
      },
    },
    setItem: {
      configurable: true,
      writable: true,
      value: (key: string, value: string) => {
        const str = String(value);
        store.set(key, str);
        mockStorage[key] = str;
      },
    },
  });
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: mockStorage,
  });
}

afterEach(() => {
  cleanup();
});
