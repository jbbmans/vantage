import { formatDollars, formatNumber } from './metrics.ts';
import { movement, type Movement } from './delta.ts';
import type { Analysis } from './analytics.ts';
import type { MetricsConfig } from './constants.ts';

/**
 * What an analysis says in words (ADR-0070): its takeaways, each a short statement and the sentence that supports it,
 * and the headline of each section of its PDF, the sentence that says what that section's figures show. The Report
 * analysis page and the PDF say the same. Every word comes from a figure the analysis holds and shows; nothing here
 * judges the work, and nothing is said that a figure does not support.
 */

export interface Takeaway { lead: string; text: string }

/** What the words are drawn from: an analysis, before its summary is written. */
export type StoryOf = Omit<Analysis, 'summary' | 'takeaways' | 'appendix'>;
type Currency = Pick<MetricsConfig, 'currency_label' | 'currency_symbol'>;

const n = formatNumber;
const count = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
/** "A", "A or B", "A, B or C". */
const either = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A month by its key, in full and past doubt: "2026-09" is "September 2026", where "Sep 26" could be a day. */
export function monthName(key: string, form: 'long' | 'short' | 'axis' = 'long'): string {
  const [y, m] = key.split('-').map(Number);
  const name = MONTHS[m - 1];
  if (!name || !y) return key;
  return form === 'long' ? `${name} ${y}` : form === 'short' ? `${name.slice(0, 3)} ${y}` : `${name.slice(0, 3)} ’${String(y).slice(-2)}`;
}

/** A move against the prior period in words: "up 300%", "down 50%", "up from none", "unchanged". */
export function moved(m: Movement): string {
  if (m.direction === 'flat' || m.pct === 0) return 'unchanged';
  if (m.pct == null) return m.direction === 'up' ? 'up from none' : 'down to none';
  return `${m.direction} ${n(Math.abs(m.pct))}%`;
}

/**
 * The takeaways, most telling first. What the work produced leads, since a count of entries measures typing: the
 * headline value; the actions counted; how many entries say what they achieved; where the entries fall. Then how many
 * entries there were and the pace or the longest gap, then training, awards and goals. Each is said only when its
 * figures are there to say it.
 */
export function takeawaysOf(a: StoryOf, cfg: Currency): Takeaway[] {
  const out: Takeaway[] = [];
  const cur = a.counts.current; const pri = a.counts.prior;
  const money = (v: number) => formatDollars(v, cfg.currency_symbol);
  const label = cfg.currency_label.toLowerCase();
  const kpi = (key: string) => a.kpis.find((k) => k.key === key);

  if (!cur) out.push({ lead: 'Nothing logged in the period.', text: pri ? `The prior period had ${count(pri, 'entry', 'entries')}.` : 'Nor in the prior period.' });

  const value = kpi('value'); const apart = kpi('reviewed');
  if (value && (value.value || value.prior)) {
    const parts = [
      value.prior ? `${cap(moved(value.movement))} on ${money(value.prior)} in the prior period` : 'None in the prior period',
      apart?.value ? `a further ${money(apart.value)} is tracked separately` : '',
      a.concentration.entriesWithValue > 3 && a.concentration.top3ValueShare >= 60 ? `the three largest entries carry ${n(a.concentration.top3ValueShare)}% of it` : '',
    ].filter(Boolean);
    out.push({ lead: `${money(value.value)} in headline ${label}.`, text: `${parts.join('; ')}.` });
  }

  const actions = kpi('quantity');
  if (actions?.value) {
    out.push({ lead: `${n(actions.value)} actions counted.`, text: actions.prior ? `${cap(moved(actions.movement))} on ${n(actions.prior)} in the prior period.` : 'None in the prior period.' });
  }

  const outcome = kpi('outcome');
  if (cur && outcome) {
    const said = a.monthly.reduce((s, m) => s + m.withOutcome, 0);
    const parts = [
      `${n(said)} of ${count(cur, 'entry', 'entries')} say what the work achieved`,
      a.coverage.avgStrength == null ? '' : `the average entry scores ${n(a.coverage.avgStrength)} of 5 for strength`,
      ...a.quality.slice(0, 2).map((q) => `${n(q.count)} ${q.label}`),
    ].filter(Boolean);
    out.push({ lead: `${n(outcome.value)}% state an outcome.`, text: `${parts.join('; ')}.` });
  }

  const leader = a.byArea[0];
  if (cur && leader?.entries) {
    out.push({ lead: `${leader.name} leads.`, text: `${n(leader.share)}% of entries${a.coverage.emptyAreas.length ? `; none yet under ${either(a.coverage.emptyAreas)}` : '; every area has entries'}.` });
  }

  if (cur) {
    const volume = movement(cur, pri);
    out.push({ lead: `${cap(count(cur, 'entry', 'entries'))} logged.`, text: `${pri ? `${cap(moved(volume))} on ${n(pri)} in the prior period` : 'None in the prior period'}; about ${n(a.runRate.entriesPerWeek)} a week.` });
  }

  if (a.runRate.projectedEntries != null) {
    const passed = n(Math.round((a.runRate.elapsedFraction || 0) * 100));
    out.push({ lead: `On pace for about ${count(a.runRate.projectedEntries, 'entry', 'entries')}.`, text: `${passed}% of the period has passed${a.runRate.projectedValue ? `; at the same rate it closes near ${money(a.runRate.projectedValue)} in headline ${label}` : ''}. The projection is a straight line.` });
  } else if (cur && a.consistency.longestGapDays >= 21) {
    out.push({ lead: `A gap of ${n(a.consistency.longestGapDays)} days.`, text: `The longest run without an entry; ${n(a.consistency.zeroWeeks)} of ${n(a.consistency.weeks)} weeks had none.` });
  }

  const hours = a.career.trainingHours; const awards = a.career.awards.length;
  if (hours || awards || a.goals.total) {
    out.push({ lead: `${n(hours)} training hours and ${count(awards, 'award')}.`, text: a.goals.total ? `${n(a.goals.achieved)} of ${count(a.goals.total, 'goal')} achieved; ${n(a.goals.active)} still active.` : 'No goals fall in the period.' });
  }
  return out;
}

/** The sentence at the head of each section of the analysis PDF. */
export interface Headlines { summary: string; activity: string; composition: string; largest: string; completeness: string; goals: string; career: string }

export function headlinesOf(a: StoryOf, cfg: Currency): Headlines {
  const cur = a.counts.current; const pri = a.counts.prior;
  const money = (v: number) => formatDollars(v, cfg.currency_symbol);
  const label = cfg.currency_label.toLowerCase();
  const value = a.kpis.find((k) => k.key === 'value');
  const outcome = a.kpis.find((k) => k.key === 'outcome');
  const busiest = a.monthly.reduce<StoryOf['monthly'][number] | null>((b, m) => (m.entries > (b?.entries ?? 0) ? m : b), null);
  const leader = a.byArea[0];
  const c = a.concentration;
  const fields = a.coverage.fields;
  const g = a.goals;
  // What the work produced heads the summary: its value and its actions, each with how it moved. A count of entries does
  // only when the entries carry neither.
  const actions = a.kpis.find((k) => k.key === 'quantity');
  const produced = [
    value?.value ? `${money(value.value)} in headline ${label}${value.prior ? ` (${moved(value.movement)})` : ''}` : '',
    actions?.value ? `${count(actions.value, 'action')} counted${actions.prior ? ` (${moved(actions.movement)})` : ''}` : '',
  ].filter(Boolean);
  return {
    summary: produced.length ? produced.join(' and ')
      : cur ? `${cap(count(cur, 'entry', 'entries'))} logged, none carrying a value or a count`
        : `Nothing logged in the period${pri ? `; the prior period had ${count(pri, 'entry', 'entries')}` : ''}`,
    activity: !cur ? 'No entries to chart this period'
      : a.monthly.length > 1 && busiest ? `${monthName(busiest.month)} was the busiest month, with ${count(busiest.entries, 'entry', 'entries')}; ${n(a.monthly.filter((m) => m.entries).length)} of ${n(a.monthly.length)} months have entries`
        : `${cap(count(cur, 'entry', 'entries'))} in ${a.period.label}`,
    composition: cur && leader?.entries ? `${leader.name} holds ${n(leader.share)}% of entries${a.coverage.emptyAreas.length ? `; none yet under ${either(a.coverage.emptyAreas)}` : ''}` : 'No entries to break down this period',
    largest: c.entriesWithValue
      ? `The largest entry is ${n(c.largestValueShare)}% of headline ${label}${c.entriesWithValue > 3 ? `; the three largest are ${n(c.top3ValueShare)}%` : ''}`
      : cur ? `No entry carries headline ${label}; the largest by count are below` : 'Nothing logged in the period',
    completeness: cur ? `${n(fields.filter((f) => f.pct >= 100).length)} of ${n(fields.length)} details are on every entry; ${n(outcome?.value ?? 0)}% state an outcome` : 'No entries to check this period',
    goals: g.total ? `${cap(count(g.total, 'goal'))}: ${n(g.achieved)} achieved, ${n(g.active)} active${g.missed ? `, ${n(g.missed)} missed` : ''}` : 'No goals fall in this period',
    career: `${n(a.career.trainingHours)} training hours, ${count(a.career.awards.length, 'award')} and ${count(a.career.counselings.count, 'counseling')} in the period`,
  };
}
