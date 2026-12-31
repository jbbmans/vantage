const PREFIX = 'vantage.draft.';
const seg = (v: unknown) => String(v ?? 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
export const draftKey = (userId: unknown, kind: string, id = '') => `${PREFIX}${seg(userId)}.${seg(kind)}${id ? `.${seg(id)}` : ''}`;
export function readDraft<T>(key: string): T | null { try { const raw = sessionStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; } }
export function writeDraft(key: string, value: unknown) { try { if (value == null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); } catch {} }
/** Where the narrative studio keeps a Marine's choices and hand-edited text (NarrativeStudio.tsx). */
export const NARRATIVE_PREFIX = 'vantage.narrative.';

/**
 * What is typed into a page's form and not sent, held while the page is left and come back to (useKept.ts). It is in this
 * page's memory and nowhere else: a reload or a closed tab loses it, as it always did (ADR-0026).
 */
const forms = new Map<string, object>();
/** The forms on screen, and what draws each again when what it holds changes. */
const shown = new Map<string, Set<() => void>>();
/** How many forms are held. Past that the one typed in longest ago goes, though never one on screen. */
const FORMS_HELD = 50;
export const formHeld = (key: string) => forms.get(key);
/** Holds what a form has now. One that is off the screen and holds no words is let go, and so is one cleared since it was sent. */
export function holdForm<T extends object>(key: string, change: (held: T | undefined) => T, worded: (form: T) => boolean) {
  const [held, open] = [forms.get(key) as T | undefined, shown.get(key)];
  if (!held && !open) return;
  const next = change(held);
  forms.delete(key);
  if (open || worded(next)) forms.set(key, next);
  for (const k of forms.keys()) { if (forms.size <= FORMS_HELD) break; if (!shown.has(k)) forms.delete(k); }
  open?.forEach((draw) => draw());
}
export function showForm<T extends object>(key: string, draw: () => void, worded: (form: T) => boolean) {
  const open = shown.get(key) ?? new Set();
  shown.set(key, open.add(draw));
  return () => {
    open.delete(draw);
    if (open.size) return;
    shown.delete(key);
    const held = forms.get(key) as T | undefined;
    if (held && !worded(held)) forms.delete(key);
  };
}
export function letFormGo(key: string) { forms.delete(key); shown.get(key)?.forEach((draw) => draw()); }

/** Forgets unsaved text at sign-out: drafts, what forms hold, and edited narratives, so the next person on the browser cannot read them. */
export function clearDrafts() {
  forms.clear();
  shown.forEach((open) => open.forEach((draw) => draw()));
  for (const storage of [globalThis.sessionStorage, globalThis.localStorage]) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) { const k = storage.key(i); if (k && (k.startsWith(PREFIX) || k.startsWith(NARRATIVE_PREFIX))) keys.push(k); }
      for (const k of keys) storage.removeItem(k);
    } catch {}
  }
}
