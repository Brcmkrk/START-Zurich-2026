import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApiTargetWarning } from '../components/layout/ApiTargetWarning';
import { assertLocalApiBase, isRemoteApiBase } from '../lib/config';
import i18n from '../i18n';

const t = (key: string, vars?: Record<string, string>) => i18n.t(key, vars);

describe('API target warning (#19 audit)', () => {
  it('treats relative paths and this device as local', () => {
    for (const base of ['', '/', '/api', 'http://localhost:8000', 'http://127.0.0.1:8000/', 'http://[::1]:8000', 'HTTP://LOCALHOST']) {
      expect(isRemoteApiBase(base), base).toBe(false);
    }
  });

  it('treats any other absolute host as remote', () => {
    for (const base of ['https://api.example.org', 'http://192.168.1.20:8000', 'https://localhost.example.org']) {
      expect(isRemoteApiBase(base), base).toBe(true);
    }
  });

  it('shows nothing for a local base', () => {
    const { container } = render(<ApiTargetWarning base="/api" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a visible warning naming the remote base', () => {
    render(<ApiTargetWarning base="https://api.example.org" />);
    expect(screen.getByText(t('app.remoteApi.title'))).toBeInTheDocument();
    expect(screen.getByText(t('app.remoteApi.body', { base: 'https://api.example.org' }))).toBeInTheDocument();
  });

  it('assertLocalApiBase allows loopback/relative bases and throws on remote ones', () => {
    expect(() => assertLocalApiBase('/api')).not.toThrow();
    expect(() => assertLocalApiBase('http://127.0.0.1:8000')).not.toThrow();
    expect(() => assertLocalApiBase('https://api.example.org')).toThrow(/non-local API base/i);
  });
});
