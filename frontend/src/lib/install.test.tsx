import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

const installButtonName = { name: 'App installieren' };
const originalInstall = Object.getOwnPropertyDescriptor(navigator, 'install');

function setNavigatorInstall(install?: () => Promise<void>) {
  Object.defineProperty(navigator, 'install', { configurable: true, value: install });
}

function setStandalone(standalone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: standalone && query === '(display-mode: standalone)',
  }));
}

async function renderInstallButton() {
  await import('../i18n');
  const { InstallButton } = await import('../components/layout/InstallButton');
  render(<InstallButton />);
}

function dispatchInstallPrompt() {
  const prompt = vi.fn(async () => {});
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return { event, prompt };
}

describe('app installation', () => {
  let windowListeners: MockInstance<Window['addEventListener']>;

  beforeEach(() => {
    vi.resetModules();
    setNavigatorInstall();
    setStandalone(false);
    windowListeners = vi.spyOn(window, 'addEventListener');
  });

  afterEach(() => {
    cleanup();
    // Resetting imports does not remove listeners registered on the shared window.
    for (const [type, listener, options] of windowListeners.mock.calls) {
      if (type === 'beforeinstallprompt' || type === 'appinstalled') {
        window.removeEventListener(type, listener, options);
      }
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalInstall) {
      Object.defineProperty(navigator, 'install', originalInstall);
    } else {
      Reflect.deleteProperty(navigator, 'install');
    }
  });

  it('renders no button when the browser offers no install method', async () => {
    await renderInstallButton();

    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
  });

  it('prevents the default prompt and shows the button after beforeinstallprompt', async () => {
    await renderInstallButton();

    const { event } = dispatchInstallPrompt();

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole('button', installButtonName)).toBeVisible();
  });

  it('prompts once and removes the button after using the captured event', async () => {
    const user = userEvent.setup();
    await renderInstallButton();
    const { prompt } = dispatchInstallPrompt();

    await user.click(screen.getByRole('button', installButtonName));

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();

    const { install } = await import('./install');
    await install();
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('shows the button and calls navigator.install without a captured event', async () => {
    const nativeInstall = vi.fn(async () => {});
    setNavigatorInstall(nativeInstall);
    const user = userEvent.setup();
    await renderInstallButton();

    await user.click(screen.getByRole('button', installButtonName));

    expect(nativeInstall).toHaveBeenCalledExactlyOnceWith();
    // accepted: the button goes even if the browser fires no appinstalled event
    expect(screen.queryByRole('button', installButtonName)).not.toBeInTheDocument();
  });

  it('uses navigator.install in preference to a captured event', async () => {
    const nativeInstall = vi.fn(async () => {});
    setNavigatorInstall(nativeInstall);
    const user = userEvent.setup();
    await renderInstallButton();
    const { prompt } = dispatchInstallPrompt();

    await user.click(screen.getByRole('button', installButtonName));

    expect(nativeInstall).toHaveBeenCalledExactlyOnceWith();
    expect(prompt).not.toHaveBeenCalled();
    // accepted: the button goes even if the browser fires no appinstalled event
    expect(screen.queryByRole('button', installButtonName)).not.toBeInTheDocument();
  });

  it('resolves to dismissed when navigator.install rejects with AbortError', async () => {
    setNavigatorInstall(vi.fn().mockRejectedValue(new DOMException('Canceled', 'AbortError')));
    const { install } = await import('./install');

    await expect(install()).resolves.toBe('dismissed');
  });

  it('rejects with other navigator.install errors', async () => {
    const error = new DOMException('Install failed', 'NotAllowedError');
    setNavigatorInstall(vi.fn().mockRejectedValue(error));
    const { install } = await import('./install');

    await expect(install()).rejects.toBe(error);
  });

  it('removes the button on appinstalled when a prompt was captured', async () => {
    await renderInstallButton();
    dispatchInstallPrompt();
    expect(screen.getByRole('button', installButtonName)).toBeVisible();

    fireEvent(window, new Event('appinstalled'));

    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
  });

  it('removes the button on appinstalled even when navigator.install is available', async () => {
    setNavigatorInstall(vi.fn(async () => {}));
    await renderInstallButton();
    expect(screen.getByRole('button', installButtonName)).toBeVisible();

    fireEvent(window, new Event('appinstalled'));

    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
  });

  it('never shows the button in standalone mode with a captured prompt', async () => {
    setStandalone(true);
    await renderInstallButton();
    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();

    dispatchInstallPrompt();

    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
  });

  it('never shows the button in standalone mode with navigator.install available', async () => {
    setStandalone(true);
    setNavigatorInstall(vi.fn(async () => {}));
    await renderInstallButton();

    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
  });

  it('ignores a second click while navigator.install is still running', async () => {
    let finish = () => {};
    const install = vi.fn(() => new Promise<void>((r) => (finish = r)));
    setNavigatorInstall(install);
    await renderInstallButton();
    const button = screen.getByRole('button', installButtonName);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(install).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await act(async () => finish());
  });

  it('hides the button once navigator.install resolves, without waiting for appinstalled', async () => {
    setNavigatorInstall(vi.fn(async () => {}));
    await renderInstallButton();
    fireEvent.click(screen.getByRole('button', installButtonName));
    await act(async () => {});
    expect(screen.queryByRole('button', installButtonName)).not.toBeInTheDocument();
  });

  it('keeps the button after navigator.install is dismissed', async () => {
    setNavigatorInstall(vi.fn(async () => Promise.reject(Object.assign(new Error('no'), { name: 'AbortError' }))));
    await renderInstallButton();
    fireEvent.click(screen.getByRole('button', installButtonName));
    await act(async () => {});
    const button = screen.getByRole('button', installButtonName);
    expect(button).not.toHaveAttribute('aria-disabled', 'true');
  });
});
