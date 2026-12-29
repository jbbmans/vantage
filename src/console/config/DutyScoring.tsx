import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Save } from 'lucide-react';
import { Badge, Button, Field, Input, NumberInput, Panel, Select } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import * as api from '@/lib/api';
import { formatStamp, humanize } from '@/lib/utils';
import type { OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import type { DutyType } from '../../../shared/unitConfig';
import { formatDate } from '../../../shared/metrics';
import { shiftDay } from '../../../shared/dateRange';
import type { Configuration } from '../../../shared/api/orgs';
import {
  SCORING_COMBINE, SCORING_CONDITIONS, SCORING_LIMITS, SCORING_METHODS, calculatePoints, describeRule, scoringPolicyProblems,
  type ScoringCombine, type ScoringCondition, type ScoringMethod, type ScoringPolicy, type ScoringPolicyContent, type ScoringPolicyStatus,
} from '../../../shared/dutyScoring';
import { usePendingAct } from '@/lib/useAct';

type MethodChoice = ScoringMethod | 'none';
type RuleDraft = { method: MethodChoice; points: string; bands: Array<{ from_hours: string; points: string }> };
type ScoringDraft = {
  effective_from: string; note: string; combine: ScoringCombine;
  rules: Record<string, RuleDraft>;
  multipliers: Record<ScoringCondition, { on: boolean; factor: string }>;
};
const STANDARD_BANDS = [{ from_hours: '0', points: '1' }, { from_hours: '4', points: '2' }, { from_hours: '8', points: '3' }, { from_hours: '12', points: '4' }];
const STATUS_BADGE: Record<ScoringPolicyStatus, React.ReactNode> = {
  in_force: <Badge tone="good">In force</Badge>, scheduled: <Badge tone="warn">Scheduled</Badge>,
  superseded: <Badge tone="neutral">Superseded</Badge>, withdrawn: <Badge tone="neutral">Withdrawn</Badge>,
};
/** A number typed into a box; an empty box is no number, not zero. */
const typed = (s: string) => (s.trim() === '' ? Number.NaN : Number(s));
const conditionLabel = (key: string) => SCORING_CONDITIONS.find((c) => c.key === key)?.label ?? humanize(key);
const describeMultipliers = (p: ScoringPolicyContent) => (!p.multipliers.length ? 'No multipliers.'
  : `${p.multipliers.map((m) => `${conditionLabel(m.condition)} ×${m.factor}`).join(', ')}${p.multipliers.length > 1 ? `; when several apply, ${p.combine === 'multiply' ? 'all of them multiplied' : 'the highest one'}` : ''}.`);

function contentOf(draft: ScoringDraft): ScoringPolicyContent {
  return {
    rules: Object.entries(draft.rules).filter(([, r]) => r.method !== 'none').map(([duty_type_id, r]) => (r.method === 'bands'
      ? { duty_type_id, method: r.method, points: null, bands: r.bands.map((b) => ({ from_hours: typed(b.from_hours), points: typed(b.points) })) }
      : { duty_type_id, method: r.method as ScoringMethod, points: typed(r.points), bands: null })),
    multipliers: SCORING_CONDITIONS.filter((c) => draft.multipliers[c.key].on).map((c) => ({ condition: c.key, factor: typed(draft.multipliers[c.key].factor) })),
    combine: draft.combine,
  };
}

/** A new draft, from the latest version still standing so a change starts from what is there; retired duty types drop out. */
function draftFrom(latest: ScoringPolicy | null, dutyTypes: DutyType[], earliest: string): ScoringDraft {
  const rules: Record<string, RuleDraft> = {};
  for (const d of dutyTypes) {
    const r = latest?.rules.find((x) => x.duty_type_id === d.id);
    rules[d.id] = r
      ? { method: r.method, points: r.points == null ? '' : String(r.points), bands: r.bands?.map((b) => ({ from_hours: String(b.from_hours), points: String(b.points) })) ?? STANDARD_BANDS }
      : { method: 'none', points: '', bands: STANDARD_BANDS };
  }
  const multipliers = Object.fromEntries(SCORING_CONDITIONS.map((c) => {
    const m = latest?.multipliers.find((x) => x.condition === c.key);
    return [c.key, { on: Boolean(m), factor: m ? String(m.factor) : '1.5' }];
  })) as ScoringDraft['multipliers'];
  return { effective_from: earliest, note: '', combine: latest?.combine ?? 'highest', rules, multipliers };
}

function ScoringRules({ policy, names }: { policy: ScoringPolicyContent; names: Map<string, string> }) {
  if (!policy.rules.length) return <p className="text-sm text-ink-3">It scores no duty type.</p>;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(10rem,auto)_1fr]">
      {policy.rules.map((r) => (
        <div key={r.duty_type_id} className="contents">
          <dt className="text-ink-2">{names.get(r.duty_type_id) ?? 'A duty type since removed'}</dt>
          <dd className="fig text-ink">{describeRule(r)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DutyScoring({ org, data }: { org: OrgSummary; data: Configuration }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const [draft, setDraft] = useState<ScoringDraft | null>(null);
  const [send, sending] = usePendingAct(Boolean(draft));
  const [withdrawing, setWithdrawing] = useState<ScoringPolicy | null>(null);
  const [trial, setTrial] = useState<{ duty_type_id: string; hours: string; days: string; conditions: ScoringCondition[] }>({ duty_type_id: '', hours: '24', days: '1', conditions: [] });
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', org.id] });
  const { today, current, policies } = data.scoring;
  const names = new Map(data.dutyTypes.map((d) => [d.id, d.name]));
  const inUse = data.dutyTypes.filter((d) => d.active);
  const inUseNames = new Map(inUse.map((d) => [d.id, d.name]));
  const standing = policies.filter((p) => !p.withdrawn_at);
  const latest = standing.reduce<ScoringPolicy | null>((a, p) => (!a || p.effective_from > a.effective_from ? p : a), null);
  // Tomorrow at the soonest, and after the latest version standing (the server holds it to the same).
  const earliest = shiftDay(latest && latest.effective_from > today ? latest.effective_from : today, 1);
  const inForce = policies.find((p) => p.id === current) ?? null;
  const content = draft ? contentOf(draft) : null;
  const problems = draft && content ? [
    ...scoringPolicyProblems(content, inUseNames),
    ...(draft.effective_from < earliest ? [`It takes effect ${earliest} or later.`] : []),
  ] : [];
  const tried = content ? calculatePoints(content, { duty_type_id: trial.duty_type_id || inUse[0]?.id || '', hours: typed(trial.hours), days: typed(trial.days), conditions: trial.conditions }) : null;
  const setRule = (id: string, patch: Partial<RuleDraft>) => draft && setDraft({ ...draft, rules: { ...draft.rules, [id]: { ...draft.rules[id], ...patch } } });
  const publish = async () => {
    if (!draft || !content || problems.length) return;
    const r = await send('Scoring version published.', () => api.orgPublishScoringPolicy(org.id, { ...content, effective_from: draft.effective_from, note: draft.note }), refresh);
    if (r) setDraft(null);
  };
  return (
    <Panel title="Scoring" subtitle="The points each kind of duty earns. A version never changes once published: a new one takes effect on its date, and duty stood before it keeps the points of its day."
      action={can('org.config') && inUse.length ? <Button size="sm" variant="primary" onClick={() => setDraft(draftFrom(latest, inUse, earliest))}><Plus className="h-4 w-4" />New version</Button> : undefined}>
      <div className="space-y-4">
        {inForce ? (
          <div className="space-y-2">
            <p className="text-sm text-ink"><span className="font-medium">Version {inForce.version}</span> is in force, since {formatDate(inForce.effective_from)}.</p>
            <ScoringRules policy={inForce} names={names} />
            <p className="text-xs text-ink-3">{describeMultipliers(inForce)}</p>
          </div>
        ) : <p className="text-sm text-ink-3">{inUse.length ? 'No version is in force, so duty earns no points.' : 'Add duty types first; a version scores the ones in use.'}</p>}
        {policies.length > 0 && (
          <ul aria-label="Scoring versions" className="divide-y divide-line rounded-xl border border-line">
            {policies.map((p) => {
              const { status } = p;
              return (
                <li key={p.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="flex flex-wrap items-center gap-2 text-sm text-ink"><span className="font-medium">Version {p.version}</span>{STATUS_BADGE[status]}<span className="text-ink-2">from {formatDate(p.effective_from)}</span></span>
                    <span className="block text-xs text-ink-2">{p.note}</span>
                    <span className="block text-xs text-ink-3">Published {formatStamp(p.created_at)}{p.created_by_name ? ` by ${p.created_by_name}` : ''}{p.withdrawn_at ? `; withdrawn ${formatStamp(p.withdrawn_at)}` : ''}</span>
                    {status !== 'in_force' && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-ink-2">What it scores</summary>
                        <div className="mt-1 space-y-1"><ScoringRules policy={p} names={names} /><p className="text-ink-3">{describeMultipliers(p)}</p></div>
                      </details>
                    )}
                  </span>
                  {status === 'scheduled' && can('org.config') && <Button size="xs" variant="ghost" aria-label={`Withdraw version ${p.version}`} onClick={() => setWithdrawing(p)}>Withdraw</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Dialog open={Boolean(draft)} onOpenChange={(o) => { if (!o) setDraft(null); }} size="lg" title="New scoring version"
        description="It starts from the latest version. Once published it cannot be changed; until it takes effect it can be withdrawn."
        footer={<><Button variant="ghost" onClick={() => setDraft(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={!draft?.note.trim() || problems.length > 0} onClick={publish}><Save className="h-4 w-4" />Publish</Button></>}>
        {draft && content && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
              <Field label="Takes effect" required hint={`${earliest} or later`}><Input type="date" min={earliest} value={draft.effective_from} onChange={(e) => setDraft({ ...draft, effective_from: e.target.value })} /></Field>
              <Field label="Why it changes" required hint="kept with the version and in the audit trail"><Input maxLength={SCORING_LIMITS.note} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="Command policy letter 3-26" /></Field>
            </div>

            <fieldset className="space-y-2">
              <legend className="mb-1 text-base font-medium text-ink">Points by duty type</legend>
              {inUse.map((d) => {
                const r = draft.rules[d.id];
                return (
                  <div key={d.id} className="flex flex-wrap items-start gap-2 rounded-xl border border-line p-2">
                    <span className="min-w-0 flex-1 basis-36 pt-2 text-sm text-ink">{d.name}</span>
                    <Select className="w-36" aria-label={`How ${d.name} is scored`} value={r.method} onValueChange={(v) => setRule(d.id, { method: v as MethodChoice })}
                      options={[{ value: 'none', label: 'Not scored' }, ...SCORING_METHODS.map((m) => ({ value: m.key, label: m.label }))]} />
                    {r.method !== 'none' && r.method !== 'bands' && (
                      <NumberInput className="w-24" aria-label={`Points for ${d.name}`} value={r.points} onChange={(e) => setRule(d.id, { points: e.target.value })} placeholder="points" />
                    )}
                    {r.method === 'bands' && (
                      <div className="w-full space-y-1 sm:w-auto">
                        {r.bands.map((b, i) => (
                          <div key={i} className="flex items-center gap-1 text-xs text-ink-2">
                            <span>From</span>
                            <NumberInput className="w-16" aria-label={`${d.name}, length ${i + 1}, from hours`} value={b.from_hours} onChange={(e) => setRule(d.id, { bands: r.bands.map((x, j) => (j === i ? { ...x, from_hours: e.target.value } : x)) })} />
                            <span>hours:</span>
                            <NumberInput className="w-16" aria-label={`${d.name}, length ${i + 1}, points`} value={b.points} onChange={(e) => setRule(d.id, { bands: r.bands.map((x, j) => (j === i ? { ...x, points: e.target.value } : x)) })} />
                            <span>points</span>
                            {r.bands.length > 1 && <Button size="xs" variant="ghost" aria-label={`Remove ${d.name} length ${i + 1}`} onClick={() => setRule(d.id, { bands: r.bands.filter((_, j) => j !== i) })}>Remove</Button>}
                          </div>
                        ))}
                        {r.bands.length < SCORING_LIMITS.bands && <Button size="xs" variant="ghost" onClick={() => setRule(d.id, { bands: [...r.bands, { from_hours: '', points: '' }] })}><Plus className="h-3 w-3" />Add a length</Button>}
                      </div>
                    )}
                  </div>
                );
              })}
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="mb-1 text-base font-medium text-ink">Multipliers</legend>
              <p className="text-xs text-ink-3">Applied to the points when the duty falls on one of these. Duty records say which apply.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SCORING_CONDITIONS.map((c) => {
                  const m = draft.multipliers[c.key];
                  const set = (patch: Partial<typeof m>) => setDraft({ ...draft, multipliers: { ...draft.multipliers, [c.key]: { ...m, ...patch } } });
                  return (
                    <div key={c.key} className="flex items-center gap-2">
                      <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-ink"><input type="checkbox" checked={m.on} onChange={(e) => set({ on: e.target.checked })} />{c.label}</label>
                      <span className="text-xs text-ink-3" aria-hidden>×</span>
                      <NumberInput className="w-20" aria-label={`${c.label} multiplier`} disabled={!m.on} value={m.factor} onChange={(e) => set({ factor: e.target.value })} />
                    </div>
                  );
                })}
              </div>
              <Field label="When several apply" className="sm:w-72"><Select value={draft.combine} onValueChange={(v) => setDraft({ ...draft, combine: v as ScoringCombine })} options={SCORING_COMBINE.map((c) => ({ value: c.key, label: c.label }))} /></Field>
            </fieldset>

            {problems.length > 0 && (
              <ul aria-live="polite" aria-label="Before it can be published" className="space-y-0.5 text-xs text-bad">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            )}

            <fieldset className="space-y-2 rounded-xl border border-line p-3">
              <legend className="px-1 text-base font-medium text-ink">Try it</legend>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Duty" className="w-48"><Select value={trial.duty_type_id || inUse[0]?.id} onValueChange={(v) => setTrial({ ...trial, duty_type_id: v })} options={inUse.map((d) => ({ value: d.id, label: d.name }))} /></Field>
                <Field label="Hours" className="w-20"><NumberInput value={trial.hours} onChange={(e) => setTrial({ ...trial, hours: e.target.value })} /></Field>
                <Field label="Days" className="w-20"><NumberInput value={trial.days} onChange={(e) => setTrial({ ...trial, days: e.target.value })} /></Field>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {SCORING_CONDITIONS.map((c) => (
                  <label key={c.key} className="flex items-center gap-1.5 text-xs text-ink-2"><input type="checkbox" checked={trial.conditions.includes(c.key)} onChange={(e) => setTrial({ ...trial, conditions: e.target.checked ? [...trial.conditions, c.key] : trial.conditions.filter((x) => x !== c.key) })} />{c.label}</label>
                ))}
              </div>
              {tried && <p className="text-sm text-ink" aria-live="polite" data-testid="scoring-trial">
                {!tried.rule ? 'Not scored: 0 points.'
                  : <><span className="fig font-medium">{tried.points} points</span><span className="text-ink-2">{tried.factor !== 1 ? ` (${tried.base} × ${tried.factor}, ${tried.applied.map(conditionLabel).join(' and ')})` : ''}</span></>}
              </p>}
            </fieldset>
          </div>
        )}
      </Dialog>

      <ConfirmDialog open={Boolean(withdrawing)} onOpenChange={(o) => { if (!o) setWithdrawing(null); }} title={`Withdraw version ${withdrawing?.version ?? ''}?`} confirmLabel="Withdraw"
        body={`It was to take effect ${withdrawing ? formatDate(withdrawing.effective_from) : ''}. It stays on the record as withdrawn, and duty on and after that day is scored under the version before it.`}
        onConfirm={async () => { if (withdrawing && await send(`Version ${withdrawing.version} withdrawn.`, () => api.orgWithdrawScoringPolicy(org.id, withdrawing.id), refresh)) setWithdrawing(null); }} />
    </Panel>
  );
}
