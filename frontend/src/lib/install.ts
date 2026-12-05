/**
 * Installing the app: the browser's own consent UI, offered by one button that appears only when installing can work
 * (navigator.install(), or a captured beforeinstallprompt in Chrome and Edge). The event can fire before React
 * renders, so this module listens from the first import in main.tsx.
 */
interface PromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: PromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const webInstall = () => typeof (navigator as Navigator & { install?: unknown }).install === 'function';
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches ?? false;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as PromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installed = true;
    notify();
  });
}

export function canInstall(): boolean {
  return !installed && !standalone() && (webInstall() || deferred !== null);
}

export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Call straight from the click handler, so the browser still sees the user's gesture. */
export async function install(): Promise<'accepted' | 'dismissed'> {
  const nav = navigator as Navigator & { install?: () => Promise<void> };
  if (typeof nav.install === 'function') {
    try {
      await nav.install();
      return 'accepted';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'dismissed';
      throw e;
    }
  }
  const e = deferred;
  deferred = null; // single use: discard before awaiting the choice
  notify();
  if (!e) return 'dismissed';
  await e.prompt();
  return (await e.userChoice).outcome;
}
