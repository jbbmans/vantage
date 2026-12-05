/**
 * The console homes (ADR-0052): the first page of the Vantage Administrator console and of the Unit Manager console, made
 * of tiles each person arranges. What a tile shows is counts and dates about the service and its Unit Instances, never a
 * record or anything written in one (ADR-0010).
 */

/** How often a home reads again while it is open and its tab is visible. Every such read is a background read. */
export const HOME_REFRESH_MS = 30_000;

/** A session used within this long counts its person as active now. Background reads never touch a session. */
export const ACTIVE_NOW_MINUTES = 15;

/** A role that ends within this many days is named under "Waiting on you". */
export const ROLE_ENDING_DAYS = 14;

export type HealthStatus = 'ok' | 'warn' | 'fail' | 'info';
export type BackupState = 'fresh' | 'stale' | 'never' | 'not_yet';

/** One check of the service's health report, as it words it. */
export interface HealthCheck { id: string; label: string; status: HealthStatus; summary: string }
/** A check that needs attention, as the health report words it. */
export type HomeAlert = HealthCheck;

export interface FileCount { files: number; bytes: number }

/** One Unit Instance as a tile: who is on it, what it stores, its jobs and its alerts. */
export interface InstanceTile {
  id: string;
  name: string;
  short_name: string | null;
  status: string;
  health: { status: HealthStatus; alerts: HomeAlert[]; notes: HomeAlert[] };
  users: { members: number; activeNow: number; signedIn7d: number; locked: number };
  /** Lead Unit Managers who hold the role and still belong to the Unit Instance. */
  leads: number;
  /** The files its units hold, by their recorded sizes: evidence on entries, sheets uploaded to import work or file an error report (imported or not) whose bytes are kept, and team message files. */
  storage: FileCount & { evidence: FileCount; sources: FileCount; messages: FileCount };
  jobs: {
    feed: { at: string } | null;
    /** The newest disposition run that acted (not a dry run). */
    disposition: { at: string } | null;
    backup: { state: BackupState; at: string | null; ageHours: number | null };
  };
}

/**
 * Something that waits on the person reading the home, from their own permissions. `section` is a console section
 * path; `app` a path in the app. `count` is null for a fact that is not a number of things; `until` is when it ends,
 * for the page to show in the reader's own time.
 */
export interface WaitingItem { id: string; tone: 'warn' | 'info'; count: number | null; title: string; detail: string; until?: string; section?: string; app?: string }

// Layouts

export const HOME_KEYS = ['adminHome', 'consoleHome'] as const;
export type HomeKey = (typeof HOME_KEYS)[number];

/** A tile's id: a fixed tile's name, or `instance:` and a Unit Instance's id for one Unit Instance's tile. */
export const TILE_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/;
export const INSTANCE_TILE = 'instance:';
export const instanceTileId = (orgId: string) => `${INSTANCE_TILE}${orgId}`;

/** The most tiles one home may pin to the top. */
export const PINNED_MAX = 24;
/** How many ids each list of a layout holds at most; `homeLayoutSchema` in `schemas.ts` checks them. */
export const LAYOUT_MAX = { order: 40, hidden: 100, pinned: PINNED_MAX } as const;

/**
 * Where each tile goes on one home, as its person left it: the order of the fixed tiles, the tiles they hid, and the
 * tiles they pinned to the top (fixed tiles or Unit Instances), in the order pinned. A tile the home no longer offers is
 * ignored, so a saved layout never breaks a home. Kept free of the schema library, which the consoles do not load at
 * startup.
 */
export interface HomeLayout { order: string[]; hidden: string[]; pinned: string[] }

export const EMPTY_LAYOUT: HomeLayout = { order: [], hidden: [], pinned: [] };

/**
 * The order the fixed tiles take: the saved order of those the home still offers, with any tile it does not name (one
 * added since it was saved) put back right after the tile it follows in the standard order.
 */
export function orderedIds(standard: readonly string[], saved: readonly string[]): string[] {
  const known = new Set(standard);
  const out = [...new Set(saved)].filter((id) => known.has(id));
  standard.forEach((id, i) => {
    if (out.includes(id)) return;
    const before = standard.slice(0, i).reverse().find((p) => out.includes(p));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, id);
  });
  return out;
}

/**
 * The person's arrangement of the tiles a home offers: pinned first, in the order pinned, then the rest in their order.
 * A `pinOnly` tile (one Unit Instance) shows only when pinned, and is never hidden or ordered among the rest.
 */
export function arrange<T extends { id: string; pinOnly?: boolean }>(tiles: readonly T[], layout: HomeLayout | undefined): { shown: T[]; hidden: T[]; pinned: string[] } {
  const l = layout ?? EMPTY_LAYOUT;
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const fixed = tiles.filter((t) => !t.pinOnly);
  const hidden = new Set(l.hidden.filter((id) => byId.has(id) && !byId.get(id)!.pinOnly));
  const pinned = l.pinned.filter((id) => byId.has(id) && !hidden.has(id));
  const rest = orderedIds(fixed.map((t) => t.id), l.order).filter((id) => !hidden.has(id) && !pinned.includes(id));
  return { shown: [...pinned, ...rest].map((id) => byId.get(id)!), hidden: fixed.filter((t) => hidden.has(t.id)), pinned };
}
