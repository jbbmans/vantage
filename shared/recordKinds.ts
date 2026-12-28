import { AWARD_NAMES, type AWARD_TYPES, type TRAINING_TYPES } from './constants.ts';
import { escapeRe } from './metrics.ts';

/** The record types a person may move an entry between: work they did, an award, and training. */
export const MOVABLE_TABLES = ['activities', 'awards', 'trainings'] as const;
export type MovableTable = (typeof MOVABLE_TABLES)[number];
export const isMovableTable = (t: string): t is MovableTable => (MOVABLE_TABLES as readonly string[]).includes(t);

export const MOVABLE_LABELS: Record<MovableTable, { one: string; place: string }> = {
  activities: { one: 'activity', place: 'Activities' },
  awards: { one: 'award', place: 'Awards' },
  trainings: { one: 'training', place: 'Training' },
};

/**
 * The record types a move history names: the movable ones, and duty (ADR-0023). An activity that was a duty its owner
 * stood moves to Duty with the type and times only they can give, and back by undoing the move; duty moves nowhere else.
 */
export const LINEAGE_TABLES = [...MOVABLE_TABLES, 'duties'] as const;
export type LineageTable = (typeof LINEAGE_TABLES)[number];
export const isLineageTable = (t: string): t is LineageTable => (LINEAGE_TABLES as readonly string[]).includes(t);
export const LINEAGE_LABELS: Record<LineageTable, { one: string; place: string }> = { ...MOVABLE_LABELS, duties: { one: 'duty', place: 'Duty' } };

/**
 * Activities drawn from a financial case carry its key in their fingerprint (server/services/work.ts and record.ts):
 * `work:` and `case:` for a case's own entry, `draft:` for one worded from a draft. Those stay where they are, tied to
 * the case they came from.
 */
export const isDrawnFromWork = (fingerprint: unknown) => typeof fingerprint === 'string' && /^(?:work|case|draft):/.test(fingerprint);

export type AwardType = (typeof AWARD_TYPES)[number];
export type TrainingType = (typeof TRAINING_TYPES)[number];

export type KindReading =
  | { kind: 'award'; type: AwardType; name: string | null; why: string }
  | { kind: 'training'; type: TrainingType; why: string };

const AWARD_ABBREVIATIONS: Record<string, string> = {
  NAM: 'Navy and Marine Corps Achievement Medal', NMCAM: 'Navy and Marine Corps Achievement Medal',
  NCM: 'Navy and Marine Corps Commendation Medal', NMCCM: 'Navy and Marine Corps Commendation Medal',
  MSM: 'Meritorious Service Medal', JSAM: 'Joint Service Achievement Medal', JSCM: 'Joint Service Commendation Medal',
  GCM: 'Marine Corps Good Conduct Medal', MUC: 'Meritorious Unit Commendation', NUC: 'Navy Unit Commendation',
};
// LOA is left out on purpose: on a financial desk it is a line of accounting far more often than a letter of appreciation.
const AWARD_WORDS = new RegExp(`\\b(?:${[...AWARD_NAMES.map(escapeRe), ...Object.keys(AWARD_ABBREVIATIONS), 'medal', 'commendation', 'letter of appreciation',
  'certificate of (?:commendation|appreciation|achievement)', 'meritorious mast', 'challenge coin', 'coined by', 'good conduct'].join('|')})\\b`, 'i');
// Received, not handed out: "was presented the NAM", not "presented the NAM to LCpl Diaz".
const RECEIVED = /\b(?:received|receiving|awarded|was presented|presented with|got|earned|recognized with|recipient of|pinned|coined by)\b|\bfrom (?:the |my |our )?(?:co|xo|cg|sgtmaj|commanding (?:officer|general)|commander|sergeant major|battalion|regiment|division|command)\b/i;
// Writing up or moving someone else's award is work, and stays an Activity.
const OTHERS_AWARD = /\b(?:drafted|drafting|wrote|writing|written|prepared|preparing|processed|processing|routed|routing|submitted|submitting|nominated|recommended|recommending|reviewed|tracked|staffed|presented (?:\w+ ){0,6}to)\b|\bfor (?:my|his|her|their|the|our|two|three|four|five|\d+) (?:marines?|team|section|shop|subordinates?|members?|personnel)\b|\bfor (?:pvt|pfc|lcpl|cpl|sgt|ssgt|gysgt|msgt|1stsgt|mgysgt|sgtmaj|2ndlt|1stlt|capt|maj|ltcol|col)\b|\b\d+\s+(?:awards?|packages?|marines)\b/i;

const COMPLETED = /\b(?:completed|complete|completing|finished|graduated|graduate of|passed|attended|certified|earned|obtained|enrolled in|took|qualified)\b/i;
const COURSE_WORDS = /\b(?:course|courses|pme|marinenet|mci|class|classes|seminar|school|academy|certification|certificate program|degree|bachelor'?s|master'?s|associate'?s|diploma|curriculum|dep|distance education|ews|snco ?a|corporals course|sergeants course|career course|command and staff|war college|training|qualification|credential|exam|certificate)\b/i;
// Teaching, running or building training for others is work, and stays an Activity.
const OTHERS_TRAINING = /\b(?:taught|teach|teaching|instructed|instructing|instruction|led|leading|facilitated|facilitating|conducted|conducting|ran|running|organized|organizing|coordinated|coordinating|briefed|trained|training \d+|mentored|coached|developed|built|designed|wrote|scheduled|hosted|proctored)\b|\bfor (?:my|the|our|two|three|four|five|\d+) (?:marines?|personnel|students|members|section|team|shop)\b|\b\d+\s+(?:marines|students|personnel|members|graduates)\b/i;
// The readiness snapshot holds these; they are not a course.
const READINESS = /\b(?:rifle|pistol|range|pft|cft|mcmap|swim qual|gas chamber)\b/i;

function awardType(text: string): AwardType {
  if (/meritorious mast/i.test(text)) return 'meritorious_mast';
  if (/letter of appreciation/i.test(text)) return 'loa';
  if (/certificate of/i.test(text)) return 'certificate';
  if (/\bcoin(?:ed)?\b/i.test(text)) return 'coin';
  if (/unit commendation|\bMUC\b|\bNUC\b/i.test(text)) return 'unit_award';
  return 'personal_award';
}

function awardName(text: string): string | null {
  const named = AWARD_NAMES.find((n) => new RegExp(`\\b${escapeRe(n)}\\b`, 'i').test(text));
  if (named) return named;
  const abbr = Object.keys(AWARD_ABBREVIATIONS).find((a) => new RegExp(`\\b${a}\\b`).test(text));
  return abbr ? AWARD_ABBREVIATIONS[abbr] : null;
}

export function trainingType(text: string): TrainingType {
  if (/\bpme\b|corporals course|sergeants course|career course|advanced course|\bsnco ?a\b|\bews\b|command and staff|war college|\bdep\b|academy/i.test(text)) return 'pme';
  if (/\bdegree\b|bachelor|master'?s|associate'?s|college|university|credits?\b|diploma|semester/i.test(text)) return 'education';
  if (/certif|security\+|comptia|license|licence|credential|\bexam\b/i.test(text)) return 'certification';
  if (/qualif/i.test(text)) return 'qualification';
  if (/course|class|seminar|school|marinenet|\bmci\b/i.test(text)) return 'course';
  return 'training';
}

/**
 * Whether an entry's words read as an award the person received or training they completed rather than work they did.
 * Conservative: when the words could be either, it says nothing, and the entry stays an Activity. It only ever suggests;
 * nothing is moved without its owner (ADR-0015).
 */
export function recordKindOf(text: string | null | undefined): KindReading | null {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (AWARD_WORDS.test(t) && RECEIVED.test(t) && !OTHERS_AWARD.test(t)) {
    return { kind: 'award', type: awardType(t), name: awardName(t), why: 'Reads like an award you received.' };
  }
  if (COMPLETED.test(t) && COURSE_WORDS.test(t) && !OTHERS_TRAINING.test(t) && !READINESS.test(t)) {
    return { kind: 'training', type: trainingType(t), why: 'Reads like training you completed.' };
  }
  return null;
}

/** The words of an entry the classifier reads. */
export const kindText = (table: MovableTable, row: Record<string, unknown>) =>
  (table === 'awards' ? [row.name] : table === 'trainings' ? [row.title] : [row.title, row.result]).filter(Boolean).join('. ');

const clamp = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const joined = (parts: unknown[], max: number) => clamp(parts.map((p) => String(p ?? '').trim()).filter(Boolean).join('\n\n'), max);
const linksText = (links: unknown) => {
  const list = Array.isArray(links) ? links : (() => { try { return JSON.parse(String(links || '[]')); } catch { return []; } })();
  const lines = (list as Array<{ label?: string | null; url?: string | null }>).filter((l) => l?.url || l?.label).map((l) => [l.label, l.url].filter(Boolean).join(': '));
  return lines.length ? `Evidence:\n${lines.join('\n')}` : null;
};
const HOURS = /^(?:h|hr|hrs|hour|hours)$/i;
/** Whether an activity's amount is in hours, and so becomes a course's hours when it is saved as training. */
export const countsHours = (unit: unknown): boolean => HOURS.test(String(unit || '').trim());

/**
 * What an entry becomes in another record type: the fields that carry across, and sensible ones for the rest. What has
 * nowhere to go (an activity's dollar value, an award's approving authority in a course) is kept in the move's lineage snapshot,
 * and an undo puts the entry back exactly as it was.
 */
export function movedFields(from: MovableTable, row: Record<string, unknown>, to: MovableTable): Record<string, unknown> {
  const reading = recordKindOf(kindText(from, row));
  // Its timeframe carries across (ADR-0018). An activity and a course keep their days, times and "ongoing"; an award's
  // period becomes their days and theirs its period, its date the last day. What an award cannot hold (times, ongoing)
  // stays in the move's lineage snapshot.
  const span = from === 'awards'
    ? { date: row.period_start ?? row.date ?? null, end_date: row.period_start ? row.date ?? null : null, start_time: null, end_time: null, ongoing: 0 }
    : { date: row.date ?? null, end_date: row.end_date ?? null, start_time: row.start_time ?? null, end_time: row.end_time ?? null, ongoing: row.ongoing === 1 || row.ongoing === true ? 1 : 0 };
  const awardDate = span.end_date ?? span.date;
  const period = { period_start: span.end_date ? span.date : null, date: awardDate };
  if (from === 'activities') {
    const notes = joined([row.result, row.notes, linksText(row.evidence_links)], 4000);
    if (to === 'awards') {
      const planned = row.status === 'planned';
      const name = clamp((reading?.kind === 'award' && reading.name) || row.title, 200);
      // Named from what the title says ("Navy and Marine Corps Achievement Medal"), the award keeps the title's own words.
      const said = name !== clamp(row.title, 200) ? row.title : null;
      return {
        name, ...period, type: reading?.kind === 'award' ? reading.type : 'personal_award',
        status: planned ? 'planned' : 'presented', presented_at: planned ? null : awardDate, notes: said ? joined([said, notes], 4000) : notes,
      };
    }
    return {
      title: clamp(row.title, 300), ...span, type: reading?.kind === 'training' ? reading.type : trainingType(String(row.title || '')),
      hours: row.quantity != null && countsHours(row.unit_label) ? row.quantity : null, provider: clamp(row.organization, 200),
      status: row.status === 'planned' ? 'scheduled' : span.ongoing ? 'in_progress' : 'completed', notes,
    };
  }
  if (from === 'awards') {
    const done = row.status === 'presented' || row.status === 'approved';
    if (to === 'activities') return { title: clamp(row.name, 300), ...span, category: 'Recognition', status: done ? 'completed' : 'planned', notes: joined([row.citation, row.notes], 8000) };
    return { title: clamp(row.name, 300), ...span, type: trainingType(String(row.name || '')), status: done ? 'completed' : 'scheduled', notes: joined([row.citation, row.notes], 4000) };
  }
  const completed = row.status === 'completed';
  if (to === 'activities') {
    return {
      title: clamp(row.title, 300), ...span, category: 'Training & PME', status: completed ? 'completed' : 'planned', quantity: row.hours ?? null,
      unit_label: row.hours != null ? 'hours' : null, organization: clamp(row.provider, 200), notes: clamp(row.notes, 8000),
    };
  }
  return { name: clamp(row.title, 200), ...period, type: 'personal_award', status: completed ? 'presented' : 'planned', presented_at: completed ? awardDate : null, notes: joined([row.provider, row.notes], 4000) };
}

/** GET /api/record/timeline: one entry of the person's own records, read from its own table (server/services/timeline.ts). */
export interface TimelineItem {
  kind: string; table: 'activities' | 'trainings' | 'awards' | 'counselings' | 'goals' | 'duties'; id: string; date: string;
  /** The last day of an activity or course that ran longer than a day, and whether it is still going (ADR-0018). */
  end_date: string | null; ongoing: boolean; title: string;
  detail: string | null; status: string | null; from_work: boolean; href: string;
}
export interface TimelineResponse { items: TimelineItem[]; kind: string | null; counts: Record<string, number>; total: number; truncated: boolean; pending: Array<{ key: string; label: string; plannedIn: string | null }> }

/** GET /api/record/move-candidates: an activity that reads like an award received or training completed. */
export interface MoveCandidate { id: string; title: string; date: string | null; result: string | null; reading: KindReading; to: MovableTable }
export interface MoveCandidatesResponse { candidates: MoveCandidate[]; total: number }

/** GET /api/records/:table/:id/lineage. `before` and `reason` reach the entry's owner only. */
export interface LineageMove {
  id: string; from_table: LineageTable; from_id: string; to_table: LineageTable; to_id: string; method: 'move' | 'undo'; at: string; by_owner: boolean;
  reason?: string | null; before?: Record<string, unknown> | null;
}
export interface LineageResponse { moves: LineageMove[]; undo: { from_table: LineageTable } | null }

/** An entry as its table holds it after a move or its undo, its JSON fields read back. A page reads it again by id. */
export type StoredEntry = Record<string, unknown>;
/** POST /api/records/:table/:id/move: where the entry is now, and the line of its history the move wrote. */
export interface RecordMoved { table: LineageTable; id: string; lineage_id: string; record: StoredEntry }
/** POST /api/records/:table/:id/undo-move: the entry put back where it was moved from. */
export interface MoveUndone { table: LineageTable; id: string; record: StoredEntry }
