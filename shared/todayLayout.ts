/**
 * Today's layout (ADR-0080): which of Today's panels show, and their order within each part of the page. A person's own
 * arrangement comes first, then their own Unit Instance's, then the service's, then Vantage's; the nearest whole layout
 * wins. What needs you always leads the page and is never hidden, and the welcome message and the getting-started card
 * keep their own ways to be put away. No schema library here: every page loads this at startup.
 */

export const TODAY_ZONES = [
  { id: 'top', label: 'Top of the page' },
  { id: 'main', label: 'Main column, after What needs you' },
  { id: 'side', label: 'Side column' },
  { id: 'below', label: 'Below' },
] as const;
export type TodayZone = (typeof TODAY_ZONES)[number]['id'];

export const TODAY_PANELS = [
  { id: 'figures', label: 'Section figures', zone: 'top', hint: 'For leaders: the figures of the section in view.' },
  { id: 'waiting', label: 'Waiting on someone else', zone: 'main', hint: 'What you asked of others, and work that waits on them.' },
  { id: 'available', label: 'Open to claim', zone: 'main', hint: 'Unassigned work in your units.' },
  { id: 'changes', label: 'Since you last looked', zone: 'side', hint: 'What changed on your records and work.' },
  { id: 'personal', label: 'Your record and development', zone: 'side', hint: 'Your figures, goals and next career step.' },
  { id: 'pickUp', label: 'Pick up where you left off', zone: 'side', hint: 'What you were working on last.' },
  { id: 'unit', label: 'The unit in view', zone: 'below', hint: 'What needs a decision in the unit you are viewing, or how it is doing.' },
  { id: 'outcomes', label: 'Outcomes you logged', zone: 'below', hint: 'Your outcomes over the period, and where you stand.' },
] as const satisfies ReadonlyArray<{ id: string; label: string; zone: TodayZone; hint: string }>;

export type TodayPanelId = (typeof TODAY_PANELS)[number]['id'];
export const TODAY_PANEL_IDS = TODAY_PANELS.map((p) => p.id) as unknown as readonly [TodayPanelId, ...TodayPanelId[]];
export const isTodayPanel = (value: unknown): value is TodayPanelId => (TODAY_PANEL_IDS as readonly unknown[]).includes(value);
export const zoneOf = (id: TodayPanelId): TodayZone => TODAY_PANELS.find((p) => p.id === id)?.zone ?? 'below';

/** A layout: the panels hidden, and every panel in the order it stands within its part of the page. */
export interface TodayLayout { hidden: TodayPanelId[]; order: TodayPanelId[] }

export const DEFAULT_TODAY_LAYOUT: TodayLayout = { hidden: [], order: [...TODAY_PANEL_IDS] };

/**
 * A layout as it is kept: known panels only, once each. The order names every panel, those a layout left out after the
 * rest in Vantage's order, so a panel added later takes its place. Null where there is no layout at all.
 */
export function readTodayLayout(value: unknown): TodayLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { hidden, order } = value as { hidden?: unknown; order?: unknown };
  const known = (list: unknown): TodayPanelId[] => (Array.isArray(list) ? [...new Set(list.filter(isTodayPanel))] : []);
  const named = known(order);
  const shut = known(hidden);
  return { hidden: TODAY_PANEL_IDS.filter((id) => shut.includes(id)), order: [...named, ...TODAY_PANEL_IDS.filter((id) => !named.includes(id))] };
}

/** Whether two layouts show the same panels in the same places. */
export const sameLayout = (a: TodayLayout, b: TodayLayout): boolean =>
  a.hidden.join(',') === b.hidden.join(',') && a.order.join(',') === b.order.join(',');

/** The layout a person sees: their own, else their own Unit Instance's, else the service's, else Vantage's. */
export function effectiveTodayLayout(person: unknown, unit: TodayLayout | null | undefined, service: TodayLayout | null | undefined): TodayLayout {
  return readTodayLayout(person) ?? readTodayLayout(unit) ?? readTodayLayout(service) ?? DEFAULT_TODAY_LAYOUT;
}

/** The panels of one part of the page that show, in their order. */
export const panelsIn = (layout: TodayLayout, zone: TodayZone): TodayPanelId[] =>
  layout.order.filter((id) => zoneOf(id) === zone && !layout.hidden.includes(id));

/** Moves a panel one place up or down among the panels of its own part of the page; the others keep their places. */
export function movePanel(layout: TodayLayout, id: TodayPanelId, by: -1 | 1): TodayLayout {
  const zone = zoneOf(id);
  const mates = layout.order.filter((p) => zoneOf(p) === zone);
  const at = mates.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= mates.length) return layout;
  [mates[at], mates[to]] = [mates[to], mates[at]];
  let next = 0;
  return { ...layout, order: layout.order.map((p) => (zoneOf(p) === zone ? mates[next++] : p)) };
}
