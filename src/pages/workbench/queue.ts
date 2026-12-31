import { isoDay, todayIso } from '@/lib/utils';
import { calendarNow } from '@/lib/calendar';
import type { RestoreWorkResult } from '../../../shared/api/work';
import { formatNumber } from '../../../shared/metrics';
import { PROCEDURE_LIST } from '../../../shared/procedures';

/** The queue's stage filter: the three stages people work in (Open, Working, Done), using the stored names of older saved views. */
export const STATES = [
  { value: 'active', label: 'All active stages' },
  { value: '', label: 'Any stage' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'Working' },
  { value: 'resolved', label: 'Done' },
];

/** Every stored state by the stage people see it as, so a copied row reads as the screen does. */
export const STATE_LABEL: Record<string, string> = { open: 'Open', in_progress: 'Working', waiting: 'Working', resolved: 'Done', not_applicable: 'Done' };

/**
 * The grid's columns. Their fixed widths, the checkbox and the actions come to 844px, so the whole row, its buttons
 * included, fits beside the menu on a 1366px laptop screen with the rest left to the title. The document column holds a
 * fifteen-character standard document number whole; anything longer wraps to a second line rather than being cut.
 * A row is never narrower than 65rem (1040px, or 1170px with Text size: Large), which leaves the title 12.25rem at the
 * least. The columns and that width grow with the text together, and the list scrolls sideways where it has less room,
 * under a row's buttons, which stay in sight.
 */
export const COLUMNS = [
  { key: 'reference', label: 'Document', width: 'w-[9.25rem]' },
  { key: 'title', label: 'What it is', width: '' },
  { key: 'state', label: 'Stage', width: 'w-[5.5rem]' },
  { key: 'due_date', label: 'Due', width: 'w-[6.25rem]' },
  { key: 'amount', label: 'Amount', width: 'w-[6.5rem]' },
  { key: 'claimed', label: 'Held by', width: 'w-[9.5rem]' },
];

/**
 * A row, in pixels at either text size: two lines of a title take 36 of them at Standard and 41 at Large. A finger's
 * larger buttons can need more (useRowHeight).
 */
export const ROW_HEIGHT = 52;
/** A compact row: one line of title, about half again as many rows on a laptop screen. */
export const COMPACT_ROW_HEIGHT = 36;
export const WINDOW_OVERSCAN = 8;

/** Compact rows are a choice of this browser, as a column width is: kept in its storage, never sent anywhere. */
const COMPACT_KEY = 'vantage.queue.compact';
export function readCompactRows(store: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): boolean {
  try { return store?.getItem(COMPACT_KEY) === '1'; } catch { return false; }
}
export function saveCompactRows(on: boolean, store: Pick<Storage, 'setItem' | 'removeItem'> | null = globalThis.localStorage ?? null) {
  try { if (on) store?.setItem(COMPACT_KEY, '1'); else store?.removeItem(COMPACT_KEY); } catch { /* storage refused: the choice lasts this visit */ }
}

export interface Query {
  state: string; active: boolean; claimed: string; q: string; sort: string; direction: 'asc' | 'desc'; unit_id: string; procedure: string; limit: number; offset: number;
  /** Past due and still open. */
  overdue: boolean;
}

export const DEFAULT_QUERY: Query = { state: '', active: true, claimed: '', q: '', sort: 'due_date', direction: 'asc', unit_id: '', procedure: '', limit: 200, offset: 0, overdue: false };

/** The pills under "Whose work", and what each sets. */
export const WHOSE_WORK = [
  ['open', 'All open work', { active: true, claimed: '', state: '', overdue: false }],
  ['nobody', 'Open to claim', { active: true, claimed: 'nobody', state: '', overdue: false }],
  ['me', 'Mine', { active: true, claimed: 'me', state: '', overdue: false }],
  ['overdue', 'Overdue', { active: true, claimed: '', state: '', overdue: true }],
  ['resolved', 'Done', { active: false, claimed: '', state: 'resolved', overdue: false }],
] as const;
export const pillOn = (query: Query, patch: (typeof WHOSE_WORK)[number][2]) =>
  query.active === patch.active && query.claimed === patch.claimed && query.state === patch.state && query.overdue === patch.overdue;
/** Whether something is on that only the Filter row says: a procedure, a unit, or a stage and holder no pill stands for. */
export const needsFilterRow = (query: Query) => Boolean(query.procedure || query.unit_id) || !WHOSE_WORK.some(([, , patch]) => pillOn(query, patch));

/** The day before today on the viewer's calendar: due on or before it, and still open, is overdue. */
export const yesterday = () => { const d = calendarNow(); d.setDate(d.getDate() - 1); return isoDay(d); };
export const isClosedRow = (row: { state?: string }) => ['resolved', 'not_applicable'].includes(String(row.state));
/** Where the cursor is now: on its case if that case is still listed, otherwise at the same place in the list. */
export const cursorIndex = (at: { id: string | null; index: number }, rows: Array<{ id: string }>) => {
  const found = at.id ? rows.findIndex((row) => row.id === at.id) : -1;
  return found >= 0 ? found : Math.max(0, Math.min(at.index, rows.length - 1));
};
export const isOverdue = (row: { due_date?: string | null; state?: string }) => Boolean(row.due_date && row.due_date < todayIso() && !isClosedRow(row));
/** What a row's checkbox selects, by the case's reference and title: a case with no reference is not named by its key. */
export const selectLabel = (row: { reference?: string | null; title?: string | null }) => `Select ${[row.reference, row.title].filter(Boolean).join(', ')}`;
export const PROCEDURE_FILTER = [
  { value: '', label: 'Any procedure' },
  ...PROCEDURE_LIST.map((p) => ({ value: p.key, label: p.short })),
  { value: 'none', label: 'No procedure' },
];

/**
 * What a restore did, for its notice. The next plain notice takes the place of the last one, so what came back and what
 * did not are said together.
 */
export function restoredText({ restored, refused }: RestoreWorkResult, where = ''): string {
  const back = restored.length === 1 ? `Restored${where}.` : restored.length ? `Restored ${formatNumber(restored.length)} documents${where}.` : '';
  const kept = refused.length > 1 ? `${formatNumber(refused.length)} could not be restored. ${refused[0].reason}` : refused[0]?.reason;
  return [back, kept].filter(Boolean).join(' ');
}
