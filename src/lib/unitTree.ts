/** What a unit needs to take its place in a tree. */
export interface TreeUnit { id: string; name: string; short_name?: string | null; parent_id: string | null }

const label = (u: TreeUnit) => u.short_name || u.name;

/**
 * Units in tree order, each with its depth: a command, then the units beneath it, siblings by name. A unit whose parent
 * is not in the list starts a tree of its own, so nothing given is left out.
 */
export function treeOf<T extends TreeUnit>(units: T[]): Array<T & { depth: number }> {
  const known = new Set(units.map((u) => u.id));
  const out: Array<T & { depth: number }> = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    units.filter((u) => (parent === null ? !u.parent_id || !known.has(u.parent_id) : u.parent_id === parent)).sort((a, b) => a.name.localeCompare(b.name))
      .forEach((u) => { if (!seen.has(u.id)) { seen.add(u.id); out.push({ ...u, depth }); walk(u.id, depth + 1); } });
  };
  walk(null, 0);
  return out;
}

/** The units as choices for a select, indented by depth. */
export const unitOptions = (units: TreeUnit[]) => treeOf(units).map((u) => ({ value: u.id, label: `${'· '.repeat(u.depth)}${label(u)}` }));
