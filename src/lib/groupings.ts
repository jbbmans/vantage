import { THEME_SEP, themeKey } from '../../shared/writer/themes.ts';

/**
 * Changes to the groupings a Marine keeps in the narrative studio (shared/writer/themes.ts). A grouping is kept as the
 * entries that name its statements, one apiece, joined into one string; the writer reads it against the record each
 * time. Taking, changing and undoing one are all the same change: what it speaks for now is let go, and what it is to
 * hold from here on is kept in its place.
 */
export interface Kept { themes: string[]; pin: string[] }

/**
 * One grouping, as it stands and as it is to be: the entries it speaks for now (none for a new one), its sentence's
 * key when it has one, and the entries that name its statements from here on (fewer than two puts it back apart).
 */
export interface Regroup { covers: readonly string[]; key?: string; ids: readonly string[] }

export const idsOf = (spec: string) => spec.split(THEME_SEP).filter(Boolean);

/**
 * The choices after the changes, in order. A grouping that names any entry of a changed one goes, so no entry is ever
 * named twice. "Always keep" follows a grouping to its new key, and goes with one that is put back apart.
 */
export function regroup(kept: Kept, changes: readonly Regroup[]): Kept {
  let themes = kept.themes;
  let pin = kept.pin;
  for (const c of changes) {
    const gone = new Set([...c.covers, ...c.ids]);
    themes = themes.filter((spec) => !idsOf(spec).some((id) => gone.has(id)));
    const spec = c.ids.length >= 2 ? c.ids.join(THEME_SEP) : null;
    if (spec) themes = [...themes, spec];
    if (c.key) pin = pin.flatMap((k) => (k !== c.key ? [k] : spec ? [themeKey(spec)] : []));
  }
  return { themes, pin: [...new Set(pin)] };
}
