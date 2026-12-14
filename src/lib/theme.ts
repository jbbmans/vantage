export type ThemeMode = 'light' | 'dark' | 'system';

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function syncThemeColor() {
  const canvas = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
  if (canvas) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', `rgb(${canvas.split(/\s+/).join(', ')})`);
}

export function applyTheme(mode: ThemeMode) {
  const resolved = resolveTheme(mode);
  document.documentElement.setAttribute('data-theme', resolved);
  syncThemeColor();
  try { localStorage.setItem('vantage.theme', mode); } catch {}
}

export function applyAccent(accent: string) {
  document.documentElement.setAttribute('data-accent', accent);
  syncThemeColor();
  try { localStorage.setItem('vantage.accent', accent); } catch {}
}

export function applyDensity(density: string) {
  document.documentElement.setAttribute('data-density', density);
}

/** Standard or large text (ADR-0078), kept for the next page load so the page does not resize as it opens. */
export function applyTextSize(size: string) {
  if (size === 'large') document.documentElement.setAttribute('data-text-size', 'large');
  else document.documentElement.removeAttribute('data-text-size');
  try { localStorage.setItem('vantage.textSize', size); } catch {}
}

export function storedTheme(): ThemeMode {
  try {
    const value = localStorage.getItem('vantage.theme');
    return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
  } catch { return 'system'; }
}
