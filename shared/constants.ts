export const CATEGORIES = [
  'Fiscal & Financial',
  'Leadership',
  'Training & PME',
  'Administration',
  'Operations',
  'Project Work',
  'Recognition',
  'Volunteer Service',
  'Communications',
  'Other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_COLORS: Record<Category, string> = {
  'Fiscal & Financial': '#1f9d6a',
  Leadership: '#d98b1f',
  'Training & PME': '#7c5cf0',
  Administration: '#6b7a8f',
  Operations: '#149ca6',
  'Project Work': '#c33fb8',
  Recognition: '#e0506f',
  'Volunteer Service': '#7fb31d',
  Communications: '#9264e6',
  Other: '#54627a',
};

export const JEPES_AREAS = ['Individual Character', 'MOS / Mission Accomplishment', 'Leadership', 'Unassigned'] as const;
export const JEPES_CORE = ['Individual Character', 'MOS / Mission Accomplishment', 'Leadership'] as const;
export const FITREP_AREAS = [
  'Mission Accomplishment',
  'Individual Character',
  'Leadership',
  'Intellect and Wisdom',
  'Evaluation Responsibilities',
] as const;
export const EVAL_AREAS = [...new Set([...JEPES_AREAS, ...FITREP_AREAS])] as readonly string[];

export interface DollarType { key: string; label: string; verb: string; summable: boolean; definition: string }
export const DOLLAR_TYPES: readonly DollarType[] = [
  { key: 'reconciled', label: 'Reconciled', verb: 'reconciled', summable: true, definition: 'Funds you brought into agreement between systems of record.' },
  { key: 'obligated', label: 'Obligated', verb: 'obligated', summable: true, definition: 'Funds committed against a document you processed.' },
  { key: 'saved', label: 'Saved', verb: 'saved', summable: true, definition: 'Funds recovered, deobligated, or avoided as a direct result of your action.' },
  { key: 'reviewed', label: 'Reviewed', verb: 'reviewed', summable: false, definition: 'Funds that passed through your review without a balance change.' },
  { key: 'impact', label: 'Impact', verb: 'impacted', summable: true, definition: 'General fiscal impact that does not fit a narrower type.' },
];

export const UNIT_SUGGESTIONS = [
  'ULOs', 'UMTs', 'MIPRs', 'documents', 'transactions', 'validations', 'reconciliations', 'reports',
  'hours', 'Marines', 'personnel', 'briefs', 'audits', 'accounts', 'tickets',
];

export interface MetricsConfig {
  currency_label: string;
  currency_symbol: string;
  value_types: DollarType[];
  categories: Array<{ name: string; color: string }>;
  unit_suggestions: string[];
}
export const DEFAULT_METRICS: MetricsConfig = {
  currency_label: 'Dollars',
  currency_symbol: '$',
  value_types: DOLLAR_TYPES.map((d) => ({ ...d })),
  categories: CATEGORIES.map((name) => ({ name, color: CATEGORY_COLORS[name] })),
  unit_suggestions: [...UNIT_SUGGESTIONS],
};
export const CATEGORY_PALETTE = ['#1f9d6a', '#d98b1f', '#7c5cf0', '#6b7a8f', '#149ca6', '#c33fb8', '#e0506f', '#7fb31d', '#9264e6', '#54627a', '#2f6fd6', '#b8862b'];

export const summableKeys = (cfg: MetricsConfig = DEFAULT_METRICS) => cfg.value_types.filter((d) => d.summable).map((d) => d.key);
export const isSummable = (type: string | null | undefined, cfg: MetricsConfig = DEFAULT_METRICS) => !type || summableKeys(cfg).includes(type);
export const valueType = (key: string | null | undefined, cfg: MetricsConfig = DEFAULT_METRICS) => cfg.value_types.find((d) => d.key === key) || null;
/** A value type by its name, or by its key where the type was removed since; nothing where the entry has none. */
export const valueTypeLabel = (key: string | null | undefined, cfg: MetricsConfig = DEFAULT_METRICS) => valueType(key, cfg)?.label || key || '';
export const categoryNames = (cfg: MetricsConfig = DEFAULT_METRICS) => cfg.categories.map((c) => c.name);
export function categoryColor(name: string | null | undefined, cfg: MetricsConfig = DEFAULT_METRICS): string {
  const hit = cfg.categories.find((c) => c.name === (name || 'Other'));
  if (hit) return hit.color;
  let h = 0; for (const ch of String(name || 'Other')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CATEGORY_PALETTE[h % CATEGORY_PALETTE.length];
}
export function dollarSumRule(cfg: MetricsConfig = DEFAULT_METRICS): string {
  const inn = cfg.value_types.filter((d) => d.summable).map((d) => d.label);
  const out = cfg.value_types.filter((d) => !d.summable).map((d) => d.label);
  const label = cfg.currency_label.toLowerCase();
  if (!out.length) return `Headline totals sum every ${label} type: ${inn.join(', ')}.`;
  return `Headline totals sum ${inn.join(', ')}. ${out.join(' and ')} ${out.length === 1 ? 'is' : 'are'} tracked separately: ${label} crossing your desk are not ${label} you moved.`;
}
export function normalizeMetrics(input: unknown): MetricsConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number, fallback: string) => { const s = String(v ?? '').trim().slice(0, max); return s || fallback; };
  const types = Array.isArray(raw.value_types) ? raw.value_types : [];
  const seen = new Set<string>();
  const value_types: DollarType[] = [];
  for (const t of types as Array<Record<string, unknown>>) {
    const key = String(t?.key ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = str(t.label, 40, key);
    value_types.push({ key, label, verb: str(t.verb, 40, label.toLowerCase()), summable: t.summable !== false, definition: String(t.definition ?? '').trim().slice(0, 200) });
    if (value_types.length >= 20) break;
  }
  const cats = Array.isArray(raw.categories) ? raw.categories : [];
  const names = new Set<string>();
  const categories: Array<{ name: string; color: string }> = [];
  for (const c of cats as Array<Record<string, unknown> | string>) {
    const name = str(typeof c === 'string' ? c : c?.name, 60, '');
    if (!name || names.has(name)) continue;
    names.add(name);
    const color = typeof c === 'object' && c && /^#[0-9a-f]{6}$/i.test(String(c.color || '')) ? String(c.color).toLowerCase() : CATEGORY_PALETTE[categories.length % CATEGORY_PALETTE.length];
    categories.push({ name, color });
    if (categories.length >= 40) break;
  }
  const units = Array.isArray(raw.unit_suggestions) ? [...new Set((raw.unit_suggestions as unknown[]).map((u) => String(u ?? '').trim().slice(0, 30)).filter(Boolean))].slice(0, 60) : [];
  return {
    currency_label: str(raw.currency_label, 30, DEFAULT_METRICS.currency_label),
    currency_symbol: String(raw.currency_symbol ?? '$').trim().slice(0, 4) || '$',
    value_types: value_types.length ? value_types : DEFAULT_METRICS.value_types.map((d) => ({ ...d })),
    categories: categories.length ? categories : DEFAULT_METRICS.categories.map((c) => ({ ...c })),
    unit_suggestions: units.length ? units : [...DEFAULT_METRICS.unit_suggestions],
  };
}

export const VISIBILITIES = ['private', 'unit'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** What a retention schedule's anonymize disposition writes over each identifying field (server/services/retention.ts). */
export const REDACTED = '[redacted under retention schedule]';

export const ACTIVITY_STATUS = ['completed', 'planned'] as const;
/**
 * Whether an activity is work done. A planned entry counts once it is done: every figure that adds finished work up,
 * and everything written from it, leaves it out until then, while the lists show it. In SQL, `status <> 'planned'` (the
 * column is never null). For activities only: courses and awards have statuses of their own.
 */
export const isDone = (a: { status?: unknown }) => a.status !== 'planned';
export const WORK_STATUS = ['planned', 'active', 'waiting', 'completed'] as const;
export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export const GOAL_TYPES = ['annual', 'quarterly', 'monthly', 'professional', 'developmental', 'performance'] as const;
/** How a goal reads its figures: which way it counts, how entries add up, and whose they are. */
export const GOAL_DIRECTIONS = ['increase', 'decrease', 'threshold', 'completion'] as const;
export const GOAL_AGGREGATIONS = ['sum', 'max', 'min', 'average', 'latest', 'distinct'] as const;
export const GOAL_MEASURED_FOR = ['subject', 'unit'] as const;
export const GOAL_STATUS = ['active', 'achieved', 'paused', 'missed'] as const;
export const GOAL_METRICS = ['manual', 'activity_count', 'activity_dollars', 'activity_quantity', 'training_hours'] as const;
export const TRAINING_TYPES = ['pme', 'course', 'qualification', 'certification', 'education', 'skill', 'training'] as const;
export const TRAINING_STATUS = ['completed', 'in_progress', 'scheduled'] as const;
export const AWARD_TYPES = ['personal_award', 'unit_award', 'meritorious_mast', 'certificate', 'loa', 'coin', 'other'] as const;
export const AWARD_STATUS = ['planned', 'recommended', 'submitted', 'approved', 'presented', 'declined'] as const;
export const AWARD_NAMES = [
  'Navy and Marine Corps Achievement Medal',
  'Navy and Marine Corps Commendation Medal',
  'Meritorious Service Medal',
  'Joint Service Achievement Medal',
  'Joint Service Commendation Medal',
  'Marine Corps Good Conduct Medal',
  'Certificate of Commendation',
  'Letter of Appreciation',
  'Meritorious Mast',
  'Meritorious Unit Commendation',
  'Navy Unit Commendation',
];
export const COUNSELING_TYPES = ['initial', 'monthly', 'quarterly', 'semi_annual', 'event', 'career', 'other'] as const;

export const DEGREES = ['associate', 'bachelor', 'master', 'doctorate'] as const;
export const PME_STATUS = ['none', 'distance', 'resident'] as const;
/** The belts a Marine can hold, from none (MCTFS code MMA, value 0 on JEPES Tables 1 and 2) to Black 3rd. */
export const MCMAP_BELTS = ['Unqualified', 'Tan', 'Grey', 'Green', 'Brown', 'Black 1st', 'Black 2nd', 'Black 3rd'] as const;
export const RIFLE_QUALS = ['Unqualified', 'Marksman', 'Sharpshooter', 'Expert'] as const;

export const ECHELONS = [
  { value: 'command', label: 'Command' },
  { value: 'duty_station', label: 'Duty station' },
  { value: 'msc', label: 'Major Subordinate Command' },
  { value: 'regiment', label: 'Regiment / Group' },
  { value: 'battalion', label: 'Battalion / Squadron' },
  { value: 'company', label: 'Company / Battery' },
  { value: 'section', label: 'Section / Shop' },
  { value: 'platoon', label: 'Platoon' },
  { value: 'squad', label: 'Squad' },
  { value: 'fire_team', label: 'Fire Team' },
] as const;

export const FISCAL_YEAR_START_MONTH = 9;

const CATEGORY_HINTS: Array<[RegExp, Category]> = [
  // The section's own words for its work count in the plural too: "closed 3 NULOs", "cleared 12 UDOs".
  [/\bn?ulos?\b|\budos?\b|\bumts?\b|\bmiprs?\b|reconcil|obligat|deobligat|fiscal|budget|funds?\b|dai\b|advana|sabrs|audit|invoice|disburse|comptroller/i, 'Fiscal & Financial'],
  [/\bloa\b|award|commendat|certificate|meritorious|recogni/i, 'Recognition'],
  [/mentor|counsel|supervis|\bled\b|\bleading\b|\blead\b|billet|charge of|class leader|instruct/i, 'Leadership'],
  [/\bpme\b|course|seminar|school|certif|training|marinenet|belt\b|study|degree/i, 'Training & PME'],
  [/volunteer|community|color guard|funeral detail|charity/i, 'Volunteer Service'],
  [/brief|email|correspond|memo|present|deck\b|slide/i, 'Communications'],
  [/project|initiative|built|develop|tracker|workbook|automat|tool\b/i, 'Project Work'],
  [/exercise|deploy|duty|watch|saf\b|guard|operation|field\b|range\b/i, 'Operations'],
  [/roster|paperwork|filing|admin|process|route|log\b|record/i, 'Administration'],
];

export function suggestCategory(text = ''): Category {
  for (const [pattern, category] of CATEGORY_HINTS) if (pattern.test(text)) return category;
  return 'Other';
}

export function suggestEvalArea(text = '', category = ''): string {
  if (/mentor|counsel|supervis|\bled\b|class leader|\bteam\b|billet/i.test(text)) return 'Leadership';
  if (/integrity|volunteer|conduct|character|community|standard/i.test(text)) return 'Individual Character';
  if (category === 'Leadership') return 'Leadership';
  if (category === 'Volunteer Service') return 'Individual Character';
  if (['Fiscal & Financial', 'Operations', 'Project Work', 'Administration'].includes(category)) return 'MOS / Mission Accomplishment';
  return 'Unassigned';
}

/** The first entry is the default for an account that has never chosen one. */
export const ACCENTS = [
  { id: 'cobalt', label: 'Cobalt', hint: 'Warm grey and one blue, the default' },
  { id: 'ocean', label: 'Ocean', hint: 'Sea blue' },
  { id: 'teal', label: 'Teal', hint: 'Summit teal, from the mark' },
  { id: 'forest', label: 'Forest', hint: 'Deep green' },
  { id: 'olive', label: 'Olive', hint: 'Woodland green' },
  { id: 'coyote', label: 'Coyote', hint: 'Coyote brown, like the gear' },
  { id: 'desert', label: 'Desert', hint: 'Sand and khaki' },
  { id: 'ember', label: 'Ember', hint: 'Warm amber' },
  { id: 'scarlet', label: 'Scarlet & Gold', hint: 'Marine Corps colors' },
  { id: 'rose', label: 'Rose', hint: 'Deep rose' },
  { id: 'violet', label: 'Violet', hint: 'Deep violet' },
  { id: 'steel', label: 'Steel', hint: 'Neutral graphite' },
] as const;
export type AccentId = (typeof ACCENTS)[number]['id'];
export const DEFAULT_ACCENT: AccentId = ACCENTS[0].id;
