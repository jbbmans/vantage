// "Show me": find the control a step is about, bring it into view and outline it

const shown = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};

/**
 * The control a step names, as it is on screen now: the first element tagged with that name that is shown. The same
 * name can tag two elements where a layout has two (the header's Log activity, and the tab bar's on a phone).
 */
export function findAnchor(name: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tutorial~="${CSS.escape(name)}"]`)) {
    if (!el.closest('[data-tutorial-panel]') && shown(el)) return el;
  }
  return null;
}

/** A page draws after its data arrives, so the control may come a moment after the page does. */
export function waitForAnchor(name: string, ms: number, cancelled: () => boolean): Promise<HTMLElement | null> {
  const started = performance.now();
  return new Promise((resolve) => {
    const look = () => {
      if (cancelled()) return resolve(null);
      const el = findAnchor(name);
      if (el || performance.now() - started > ms) return resolve(el);
      window.setTimeout(look, 100);
    };
    look();
  });
}

export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let lit: HTMLElement | null = null;
let litTimer = 0;
export function unlight() {
  window.clearTimeout(litTimer);
  lit?.classList.remove('tutorial-spot');
  lit = null;
}

/**
 * Scrolls the control to the middle of the screen and outlines it for a few seconds. A control that takes focus gets
 * it, so a keyboard or screen reader user lands on what the step is about and can act on it at once.
 */
export function spotlight(el: HTMLElement): boolean {
  unlight();
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: still ? 'auto' : 'smooth' });
  el.classList.add('tutorial-spot');
  lit = el;
  litTimer = window.setTimeout(unlight, 4500);
  if (!el.matches(FOCUSABLE)) return false;
  el.focus({ preventScroll: true });
  return true;
}

export const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
