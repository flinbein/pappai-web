export type ThemePreference = 'light' | 'dark' | 'system';

const storageKey = 'pappai.theme';
const systemColorScheme = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function normalize(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function readTheme(): ThemePreference {
  try { return normalize(localStorage.getItem(storageKey)); }
  catch { return 'system'; }
}

let preference = readTheme();

export function getThemePreference() {
  return preference;
}

export function getResolvedTheme() {
  if (preference !== 'system') return preference;
  return systemColorScheme.matches ? 'dark' : 'light';
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function applyTheme() {
  document.documentElement.dataset.theme = getResolvedTheme();
  for (const listener of listeners) listener();
}

export function setThemePreference(next: ThemePreference) {
  try { localStorage.setItem(storageKey, next); } catch { /* The in-memory choice still applies. */ }
  if (preference === next) return;
  preference = next;
  applyTheme();
}

systemColorScheme.addEventListener('change', () => {
  if (preference === 'system') applyTheme();
});
window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || (event.key !== storageKey && event.key !== null)) return;
  // Read the latest value in case another tab updated it while the event was queued.
  const next = readTheme();
  if (preference === next) return;
  preference = next;
  applyTheme();
});
applyTheme();
