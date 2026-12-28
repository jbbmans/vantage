import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IdCard, Upload, ShieldAlert, FileSearch, Download, AlertTriangle, Play } from 'lucide-react';
import { Button, Field, Input, Select, Textarea, Panel, Badge, Switch, Skeleton, Stat, EmptyState } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { Table, DateText } from '@/components/common';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { humanize, timeAgo } from '@/lib/utils';
import { NO_VALUE } from '../../shared/metrics';
import type { Disposition, DispositionRunResult, LegalHold, RetentionSchedule, SyncPlanSummary } from '../../shared/api/orgs';
import type { Inventory, InventoryTable } from '../../shared/privacyInventory';

/** One organization's governance data, behind a recent password confirmation like the rest of the Unit Manager console. */
function useOrgData<T>(orgId: string, key: string, fn: () => Promise<T>) {
  return useQuery<T>({ queryKey: ['org', orgId, key], queryFn: () => withSudo(fn), retry: false });
}

/** The organization's personnel feed: the roster extract that keeps names, ranks and EAS dates current. */
export function PersonnelConsole({ orgId }: { orgId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const stats = useOrgData(orgId, 'personnel', () => api.orgPersonnel(orgId));
  const gaps = useOrgData(orgId, 'personnel-divergence', () => api.orgPersonnelDivergence(orgId));
  const [text, setText] = useState('');
  const [source, setSource] = useState('MCTFS');
  // What an extract would do, or did, kept with the extract and the source it was read from. Change either and it is about
  // something else, so it goes, and the new extract is previewed before it can be applied. One applied leaves the box empty.
  const [read, setRead] = useState<{ plan: SyncPlanSummary; text: string; source: string; applied: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);

  const current = read?.text === text && read.source === source ? read : null;
  const plan = current?.plan;
  const applied = Boolean(current?.applied);

  const refresh = () => { qc.invalidateQueries({ queryKey: ['org', orgId, 'personnel'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'personnel-divergence'] }); };

  const run = async (apply: boolean, confirmSeparations = false) => {
    setBusy(true);
    try {
      const res = await withSudo(() => api.orgPersonnelSync(orgId, text, source, { apply, confirmSeparations }));
      setRead({ plan: res.plan, text: apply ? '' : text, source, applied: apply });
      // Anything typed since it was sent stays.
      if (apply) { toast.success('Roster applied.'); setText((now) => (now === text ? '' : now)); refresh(); }
    } catch (e) {
      // A mass separation refused on apply is already on screen from the dry run that came before it.
      toast.error(api.errorText(e));
    } finally { setBusy(false); setConfirmApply(false); }
  };

  if (stats.isPending) return <Skeleton className="h-64" />;
  if (readFailed(stats) || !stats.data) return <div className="card"><EmptyState icon={ShieldAlert} title="Could not load the roster" description={api.errorText(stats.error)} /></div>;

  const s = stats.data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="On the roster" value={s.active.toLocaleString()} hint={`${s.separated.toLocaleString()} separated`} icon={IdCard} />
        <Stat label="Accounts the feed maintains" value={s.linkedAccounts.toLocaleString()} hint="their rank and unit are read-only to them" />
        <Stat label="Last sync" value={s.lastSync ? timeAgo(s.lastSync.at) : 'Never'} hint={s.lastSync ? `${s.lastSync.source}: +${s.lastSync.created} ~${s.lastSync.updated} -${s.lastSync.separated}` : 'no feed has run'} />
      </div>

      <Panel title="Load a roster extract" subtitle="CSV, TSV or JSON. The EDIPI column is required; everything else is matched by common header names.">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[12rem_1fr]">
          <Field label="Source" hint="named in the audit trail">
            <Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="MCTFS" />
          </Field>
          <Field label="Extract" hint={`${text.split('\n').filter(Boolean).length.toLocaleString()} lines`}>
            <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="DoD ID,Last,First,Grade,PMOS,EAS,RUC&#10;1234567890,Bolger,Evan,Sgt,3451,2027-06-30,G8" className="font-mono text-xs" />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => run(false)} loading={busy} disabled={!text.trim()}><FileSearch className="h-4 w-4" />See what would change</Button>
          <Button variant="primary" disabled={!plan || applied || busy || !text.trim()} onClick={() => setConfirmApply(true)}><Upload className="h-4 w-4" />Apply this roster</Button>
        </div>
      </Panel>

      {plan && (
        <Panel title={applied ? 'What this extract did' : 'What this extract would do'} subtitle={`${plan.rowsSeen.toLocaleString()} rows read from ${plan.source}`}>
          {plan.massSeparation && (
            <div className="card mb-3 border-warn/50 bg-warn/5 p-3" role="alert">
              <p className="flex items-center gap-2 text-base font-semibold text-ink"><AlertTriangle className="h-4 w-4 text-warn" />This would separate {plan.massSeparation.count} of {plan.massSeparation.activeBefore} people</p>
              <p className="mt-1 text-sm text-ink-2">That usually means the extract is partial rather than that the command emptied. Those people are held back; nothing about them changes unless you confirm.</p>
              <Button className="mt-2" onClick={() => run(true, true)} loading={busy}>The extract really is the whole Unit Instance: separate them</Button>
            </div>
          )}
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge tone="good">{plan.counts.creates} new</Badge>
            <Badge tone="accent">{plan.counts.updates} changed</Badge>
            <Badge tone={plan.counts.separations ? 'warn' : 'neutral'}>{plan.counts.separations} separated</Badge>
            <Badge tone="neutral">{plan.unchanged} unchanged</Badge>
            {plan.counts.conflicts > 0 && <Badge tone="bad">{plan.counts.conflicts} need a person</Badge>}
            {plan.counts.rejected > 0 && <Badge tone="bad">{plan.counts.rejected} rejected rows</Badge>}
          </div>
          {plan.separations.length > 0 && (
            <div className="card mb-3 border-warn/50 p-3">
              <p className="mb-1 text-base font-medium text-ink">{applied ? 'Separated' : 'Would be separated'}</p>
              <p className="mb-2 text-sm text-ink-2">{applied
                ? 'They left their units here, and an account that belongs to no other Unit Instance was turned off. Their records stay.'
                : 'They would leave their units here, and an account that belongs to no other Unit Instance would be turned off. Their records stay.'}</p>
              <ul className="space-y-0.5 text-xs text-ink-2">{plan.separations.map((s) => (
                <li key={s.edipi}><span className="mono">{s.edipi}</span> {s.name}: {s.listed ? 'marked separated in the extract' : 'not on the extract'}{s.hasAccount ? '' : '; has no account'}</li>
              ))}</ul>
              <ListCut shown={plan.separations.length} total={plan.counts.separations} />
            </div>
          )}
          {plan.updates.length > 0 && (
            <div className="-mx-4 mb-3 -mt-1">
              <Table label="Changed records" minWidth={520} head={<><th className="w-32">EDIPI</th><th>Name</th><th>Changes</th></>}>
                {plan.updates.map((u) => (
                  <tr key={u.edipi}><td className="mono text-xs">{u.edipi}</td><td>{u.name}</td>
                    <td className="text-xs text-ink-2">{u.changes.map((c) => `${humanize(c.field)}: ${c.from ?? NO_VALUE} → ${c.to ?? NO_VALUE}`).join('; ')}</td></tr>
                ))}
              </Table>
              <div className="px-4"><ListCut shown={plan.updates.length} total={plan.counts.updates} /></div>
            </div>
          )}
          {plan.rejected.length > 0 && (
            <div className="card p-3">
              <p className="mb-1 text-base font-medium text-ink">Rows that could not be read</p>
              <ul className="space-y-0.5 text-xs text-ink-2">{plan.rejected.map((r) => <li key={r.line}>Line {r.line}: {r.reason}</li>)}</ul>
              <ListCut shown={plan.rejected.length} total={plan.counts.rejected} />
            </div>
          )}
          {plan.conflicts.length > 0 && (
            <div className="card mt-3 p-3">
              <p className="mb-1 text-base font-medium text-ink">Held for a person to look at</p>
              <ul className="space-y-0.5 text-xs text-ink-2">{plan.conflicts.map((c, i) => <li key={i}><span className="mono">{c.edipi}</span>{c.name ? ` ${c.name}` : ''}: {c.reason}</li>)}</ul>
              <ListCut shown={plan.conflicts.length} total={plan.counts.conflicts} />
            </div>
          )}
        </Panel>
      )}

      <Panel title="Where the roster and the accounts disagree" subtitle="Each of these is somebody whose record could drift. None of them is fixed automatically.">
        {gaps.isPending ? <Skeleton className="h-24" /> : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <GapList title="Accounts with no EDIPI" rows={gaps.data?.accountsWithoutEdipi || []} render={(r) => `${r.last_name}, ${r.first_name} (@${r.username})`} empty="Every account is linked." />
            <GapList title="Accounts the roster does not list" rows={gaps.data?.accountsWithoutRoster || []} render={(r) => `${r.last_name}, ${r.first_name} (${r.edipi})`} empty="Every linked account is on the roster." />
            <GapList title="On the roster with no account" rows={gaps.data?.rosterWithoutAccount || []} render={(r) => `${r.last_name}, ${r.first_name} (${r.rank_id || 'no grade'})`} empty="Everyone on the roster has an account." />
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={confirmApply} onOpenChange={setConfirmApply}
        title="Apply this roster?"
        body={`${plan?.counts.creates || 0} people added, ${plan?.counts.updates || 0} records changed, ${plan?.counts.separations || 0} separated. Changed fields stop being editable by the people they belong to.`}
        confirmLabel="Apply the roster" onConfirm={() => run(true)}
      />
    </div>
  );
}

/** A plan carries the first hundred of each kind of change; a longer list says that it was cut. */
const ListCut = ({ shown, total }: { shown: number; total: number }) => (total > shown ? <p className="mt-1 text-xs text-ink-3">The first {shown.toLocaleString()} of {total.toLocaleString()} are listed.</p> : null);

function GapList<R extends { id?: string; edipi?: string }>({ title, rows, render, empty }: { title: string; rows: R[]; render: (r: R) => string; empty: string }) {
  return (
    <div>
      <p className="mb-1.5 text-base font-medium text-ink">{title} <span className="fig text-ink-3">{rows.length ? rows.length : ''}</span></p>
      {rows.length === 0 ? <p className="text-xs text-ink-3">{empty}</p> : (
        <ul className="max-h-56 space-y-0.5 overflow-y-auto text-xs text-ink-2">
          {rows.slice(0, 100).map((r, i) => <li key={r.id || r.edipi || i} className="truncate">{render(r)}</li>)}
        </ul>
      )}
    </div>
  );
}

type ScheduleDraft = Pick<RetentionSchedule, 'record_type' | 'disposition' | 'authority' | 'notes'> & { retain_days: number | string; enabled: boolean };
/** A hold as it is placed: an empty subject or record type is none. */
type HoldDraft = Pick<LegalHold, 'scope' | 'reason'> & { subject_id: string; record_type: string };

/** What a run's history line says about attached files (ADR-0025): "2 attached files removed", or nothing. */
const filesNote = (detail?: string | null) => detail?.split('; ').find((part) => /^[\d,]+ attached files? (removed|to remove)$/.test(part)) ?? null;

function useRetention(orgId: string) {
  const toast = useToast();
  const qc = useQueryClient();
  const data = useOrgData(orgId, 'retention', () => api.orgRetention(orgId));
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [holdDraft, setHoldDraft] = useState<HoldDraft | null>(null);
  const [preview, setPreview] = useState<DispositionRunResult | null>(null);
  const [confirmRun, setConfirmRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', orgId, 'retention'] });

  const save = async (schedule: ScheduleDraft) => {
    try { await withSudo(() => api.orgSaveSchedule(orgId, schedule)); toast.success('Schedule saved.'); setDraft(null); setPreview(null); refresh(); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const run = async (apply: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await withSudo(() => api.orgRunDisposition(orgId, apply));
      setPreview(res);
      if (res.blocked) toast.error(res.blocked);
      else if (apply) { toast.success('Disposition applied.'); refresh(); }
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); setConfirmRun(false); }
  };
  return { toast, data, draft, setDraft, holdDraft, setHoldDraft, preview, confirmRun, setConfirmRun, busy, refresh, save, run };
}

/** The organization's retention schedules, legal holds and disposition runs, over the work shared with its units. */
export function RetentionConsole({ orgId }: { orgId: string }) {
  const { toast, data, draft, setDraft, holdDraft, setHoldDraft, preview, confirmRun, setConfirmRun, busy, refresh, save, run } = useRetention(orgId);

  if (data.isPending) return <Skeleton className="h-64" />;
  if (readFailed(data) || !data.data) return <div className="card"><EmptyState icon={ShieldAlert} title="Could not load retention" description={api.errorText(data.error)} /></div>;

  const { schedules, retainableTypes, holdableTypes, holds, history } = data.data;
  const byType = new Map(schedules.map((s) => [s.record_type, s]));
  const pendingCount: number = (preview?.lines || []).reduce((n: number, l) => n + (l.disposition === 'review' ? 0 : l.eligible), 0);
  // Files left on records an earlier run anonymized are work for a run too, with no record left to count (ADR-0025).
  const pendingFiles: number = (preview?.lines || []).reduce((n: number, l: { files?: number }) => n + (l.files || 0), 0);
  // So are words left on records anonymized earlier: said before migration 038, or kept by a hold since released (ADR-0031).
  const pendingDiscussions: number = (preview?.lines || []).reduce((n: number, l: { discussions?: number }) => n + (l.discussions || 0), 0);
  // A run acts on a preview, never on the result of the run before it: after one, see what is eligible again.
  const wouldAct = preview !== null && !preview.applied && !preview.blocked && (pendingCount > 0 || pendingFiles > 0 || pendingDiscussions > 0);

  return (
    <div className="space-y-4">
      {holds.some((h) => h.scope === 'instance') && (
        <div className="card border-warn/50 bg-warn/5 p-3" role="alert">
          <p className="flex items-center gap-2 text-base font-semibold text-ink"><ShieldAlert className="h-4 w-4 text-warn" />A hold over the whole Unit Instance is open</p>
          <p className="mt-1 text-sm text-ink-2">Nothing is disposed of while it stands, whatever the schedules below say.</p>
        </div>
      )}

      <Panel title="Retention schedules" subtitle="Each one is off until you turn it on. A schedule with no citation is somebody's guess, so the authority is a field rather than a note.">
        <div className="-mx-4 -mt-1">
          <Table label="Retention schedules" minWidth={560} head={<><th>Record type</th><th className="w-28">Keep for</th><th className="w-32">Then</th><th>Authority</th><th className="w-24">Enabled</th><th className="w-16"></th></>}>
            {retainableTypes.map((type) => {
              const s = byType.get(type);
              return (
                <tr key={type}>
                  <td className="font-medium text-ink">{humanize(type)}</td>
                  <td className="fig text-xs">{s ? `${s.retain_days.toLocaleString()} days` : <span className="text-ink-3">not set</span>}</td>
                  <td className="text-xs">{s ? <Badge tone={s.disposition === 'destroy' ? 'bad' : s.disposition === 'anonymize' ? 'warn' : 'neutral'}>{humanize(s.disposition)}</Badge> : ''}</td>
                  <td className="text-xs text-ink-2">{s?.authority || ''}</td>
                  <td>{s ? <Badge tone={s.enabled ? 'good' : 'neutral'}>{s.enabled ? 'On' : 'Off'}</Badge> : ''}</td>
                  <td className="text-right"><Button size="xs" variant="ghost" onClick={() => setDraft(s ? { ...s, enabled: Boolean(s.enabled) } : { record_type: type, retain_days: 2555, disposition: 'review', authority: '', notes: '', enabled: false })}>{s ? 'Edit' : 'Set'}</Button></td>
                </tr>
              );
            })}
          </Table>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => run(false)} loading={busy}><FileSearch className="h-4 w-4" />See what is eligible</Button>
          <Button variant="danger" disabled={busy || !wouldAct} onClick={() => setConfirmRun(true)}><Play className="h-4 w-4" />Run disposition</Button>
        </div>
      </Panel>

      {preview && !preview.blocked && (
        <Panel title="What disposition would do now">
          {preview.lines.length === 0 ? <p className="text-sm text-ink-3">No schedule is enabled, so there is nothing to run.</p> : (
            <div className="-mx-4 -mt-1">
              <Table label="What disposition would do now" minWidth={620} head={<><th>Record type</th><th className="w-32">Action</th><th className="w-28">Cutoff</th><th className="w-24 text-right">Eligible</th><th className="w-24 text-right">Held</th><th className="w-24 text-right">Acted</th></>}>
                {preview.lines.map((l) => (
                  <tr key={l.record_type}>
                    <td>{humanize(l.record_type)}{l.skipped && <span className="block text-xs text-warn">{l.skipped}</span>}{l.files ? <span className="block text-xs text-ink-3">{l.files.toLocaleString()} attached {l.files === 1 ? 'file' : 'files'} {preview.applied ? 'removed' : 'would be removed'}</span> : null}{l.discussions ? <span className="block text-xs text-ink-3">The discussion on {l.discussions.toLocaleString()} {l.discussions === 1 ? 'record' : 'records'} anonymized earlier {preview.applied ? 'was redacted' : 'would be redacted'}</span> : null}</td>
                    <td className="text-xs">{humanize(l.disposition)}</td>
                    <td className="fig text-xs">{l.cutoff}</td>
                    <td className="fig text-right">{l.eligible.toLocaleString()}</td>
                    <td className="fig text-right text-ink-3">{l.held.toLocaleString()}</td>
                    <td className="fig text-right">{l.acted.toLocaleString()}</td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Panel>
      )}

      <Panel title="Legal holds" subtitle="A hold suspends disposition for what it covers and always wins over a schedule." action={<Button size="sm" onClick={() => setHoldDraft({ scope: 'instance', subject_id: '', record_type: '', reason: '' })}>Place a hold</Button>}>
        {holds.length === 0 ? <p className="text-sm text-ink-3">No holds are open.</p> : (
          <ul className="divide-y divide-line">
            {holds.map((h) => (
              <li key={h.id} className="flex items-start justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block text-base font-medium text-ink">{humanize(h.scope)}{h.record_type ? `: ${humanize(h.record_type)}` : ''}</span>
                  <span className="block text-xs text-ink-2">{h.reason}</span>
                  <span className="block text-2xs text-ink-3">placed {timeAgo(h.placed_at)}</span>
                </span>
                <Button size="xs" variant="ghost" onClick={async () => { try { await withSudo(() => api.orgReleaseHold(orgId, h.id)); toast.success('Hold released.'); refresh(); } catch (e) { toast.error(api.errorText(e)); } }}>Release</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Disposition history" subtitle="Every run, including the ones that removed nothing. A log with gaps cannot answer the question it exists for.">
        {history.length === 0 ? <p className="text-sm text-ink-3">Disposition has never run.</p> : (
          <div className="-mx-4 -mt-1">
            <Table label="Disposition history" minWidth={620} head={<><th className="w-40">When</th><th>Record type</th><th className="w-28">Action</th><th className="w-24 text-right">Eligible</th><th className="w-24 text-right">Acted</th><th className="w-20">Mode</th></>}>
              {history.map((r) => (
                <tr key={r.id}>
                  <td className="text-xs"><DateText value={r.at} /></td>
                  <td>{humanize(r.record_type)}{filesNote(r.detail) && <span className="block text-xs text-ink-3">{filesNote(r.detail)}</span>}</td>
                  <td className="text-xs">{humanize(r.disposition)}</td>
                  <td className="fig text-right">{r.eligible.toLocaleString()}</td>
                  <td className="fig text-right">{r.acted.toLocaleString()}</td>
                  <td><Badge tone={r.dry_run ? 'neutral' : 'accent'}>{r.dry_run ? 'Preview' : 'Applied'}</Badge></td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Panel>

      {draft && (
        <ConfirmDialog
          open onOpenChange={() => setDraft(null)}
          title={`Retention for ${humanize(draft.record_type)}`}
          confirmLabel="Save schedule"
          onConfirm={() => save({ ...draft, retain_days: Number(draft.retain_days) })}
          body={
            <div className="space-y-3">
              <Field label="Keep for" hint="days from the record's own date"><Input value={String(draft.retain_days)} onChange={(e) => setDraft({ ...draft, retain_days: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
              <Field label="Then">
                <Select value={draft.disposition} onValueChange={(v) => setDraft({ ...draft, disposition: v as Disposition })}
                  options={[{ value: 'review', label: 'Report only: never acts on its own' }, { value: 'anonymize', label: 'Anonymize: keep the counts, drop the words' }, { value: 'destroy', label: 'Destroy: remove the row' }]} />
              </Field>
              <Field label="Authority" hint="the schedule this comes from"><Input maxLength={300} value={draft.authority || ''} onChange={(e) => setDraft({ ...draft, authority: e.target.value })} placeholder="NARA GRS 2.2, item 010" /></Field>
              <Switch checked={Boolean(draft.enabled)} onChange={(v) => setDraft({ ...draft, enabled: v })} label="Enabled" description="Off means this schedule is recorded but never runs." />
            </div>
          }
        />
      )}

      {holdDraft && (
        <ConfirmDialog
          open onOpenChange={() => setHoldDraft(null)}
          title="Place a legal hold"
          confirmLabel="Place the hold"
          onConfirm={async () => { try { await withSudo(() => api.orgPlaceHold(orgId, { ...holdDraft, subject_id: holdDraft.subject_id || null, record_type: holdDraft.record_type || null })); toast.success('Hold placed.'); setHoldDraft(null); refresh(); } catch (e) { toast.error(api.errorText(e)); } }}
          body={
            <div className="space-y-3">
              <Field label="Covers">
                <Select value={holdDraft.scope} onValueChange={(v) => setHoldDraft({ ...holdDraft, scope: v as LegalHold['scope'] })}
                  options={[{ value: 'instance', label: 'Everything the Unit Instance holds' }, { value: 'record_type', label: 'One kind of record' }, { value: 'user', label: 'One person' }]} />
              </Field>
              {holdDraft.scope === 'record_type' && (
                <Field label="Record type"><Select value={holdDraft.record_type} onValueChange={(v) => setHoldDraft({ ...holdDraft, record_type: v })} options={holdableTypes.map((t) => ({ value: t, label: humanize(t) }))} /></Field>
              )}
              {holdDraft.scope === 'user' && <Field label="Account id" hint="from the Accounts tab"><Input value={holdDraft.subject_id} onChange={(e) => setHoldDraft({ ...holdDraft, subject_id: e.target.value })} /></Field>}
              <Field label="Reason" required><Textarea rows={2} value={holdDraft.reason} onChange={(e) => setHoldDraft({ ...holdDraft, reason: e.target.value })} placeholder="IG inquiry 2026-14" /></Field>
            </div>
          }
        />
      )}

      <ConfirmDialog
        open={confirmRun} onOpenChange={setConfirmRun} danger
        title="Run disposition now?"
        body={`This acts on ${pendingCount.toLocaleString()} records${pendingFiles ? `, removes ${pendingFiles.toLocaleString()} attached ${pendingFiles === 1 ? 'file' : 'files'}` : ''}${pendingDiscussions ? `, redacts the discussion on ${pendingDiscussions.toLocaleString()} ${pendingDiscussions === 1 ? 'record' : 'records'} anonymized earlier` : ''} and cannot be undone.`}
        confirmLabel="Run disposition" onConfirm={() => run(true)} loading={busy}
      />
    </div>
  );
}

/** The inventory as this page shows it: a demo visitor's carries no row counts. */
type InventoryView = Omit<Inventory, 'tables'> & { tables: Array<Omit<InventoryTable, 'rows'> & { rows: number | null }> };

/**
 * The privacy inventory: one organization's (orgId), the whole service's (for Vantage staff, neither given), or the
 * schema-derived one a demo visitor may see, without row counts or the export (`demo`).
 */
export function PrivacyConsole({ demo = false, orgId }: { demo?: boolean; orgId?: string } = {}) {
  const inv = useQuery<InventoryView>({
    queryKey: ['privacy-inventory', demo ? 'demo' : orgId ?? 'platform'],
    queryFn: () => (demo ? api.demoGovernance().then((r) => r.inventory) : withSudo(orgId ? () => api.orgPrivacyInventory(orgId) : api.platformPrivacyInventory)),
    retry: false,
  });
  const markdownUrl = orgId ? api.orgPrivacyInventoryUrl(orgId) : '/api/platform/privacy/inventory?format=markdown';
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const exportInventory = async () => {
    setExporting(true);
    try { const name = await withSudo(() => api.downloadFile(markdownUrl, 'vantage-data-inventory.md')); toast.success(`Downloaded ${name}.`); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setExporting(false); }
  };
  if (inv.isPending) return <Skeleton className="h-64" />;
  if (readFailed(inv) || !inv.data) return <div className="card"><EmptyState icon={ShieldAlert} title="Could not build the inventory" description={api.errorText(inv.error)} /></div>;
  const data = inv.data;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Tables holding personal data" value={data.summary.piiTables} hint={`of ${data.summary.tables} in the database`} icon={FileSearch} />
        <Stat label="Unclassified columns" value={data.summary.unclassifiedColumns} tone={data.summary.unclassifiedColumns ? 'warn' : 'good'} hint="each one is a question a PIA cannot answer yet" />
        <Stat label="Declared but absent" value={data.summary.staleColumns} tone={data.summary.staleColumns ? 'warn' : 'good'} hint="the declaration has drifted from the schema" />
      </div>

      <Panel
        title="Data inventory"
        subtitle="Built from the live database every time it is opened, so it cannot quietly stop being true the way a written document does."
        action={demo ? undefined : <Button onClick={exportInventory} loading={exporting}><Download className="h-4 w-4" />Export for the PIA</Button>}
      >
        <div className="-mx-4 -mt-1">
          <Table label="Data inventory" minWidth={680} head={<><th>Table</th><th className="w-24 text-right">Rows</th><th>Purpose</th><th className="w-40">Retention</th><th className="w-24">Gaps</th></>}>
            {data.tables.map((t) => (
              <tr key={t.table} className="cursor-pointer" onClick={() => setOpen(open === t.table ? null : t.table)}>
                <td className="font-medium text-ink">{t.table}</td>
                <td className="fig text-right text-xs">{t.rows == null ? NO_VALUE : t.rows < 0 ? 'Service-wide' : t.rows.toLocaleString()}</td>
                <td className="text-xs text-ink-2">{t.purpose || <span className="text-warn">not declared</span>}</td>
                <td className="text-xs">{t.retention ? `${t.retention.retain_days}d ${t.retention.disposition}${t.retention.enabled ? '' : ' (off)'}` : <span className="text-ink-3">none</span>}</td>
                <td>{t.unclassified.length || t.stale.length ? <Badge tone="warn">{t.unclassified.length + t.stale.length}</Badge> : <Badge tone="good">{NO_VALUE}</Badge>}</td>
              </tr>
            ))}
          </Table>
        </div>
        {open && (() => {
          const t = data.tables.find((x) => x.table === open);
          if (!t) return null;
          return (
            <div className="card mt-3 p-4">
              <p className="text-md font-semibold text-ink">{t.table}</p>
              <dl className="mt-2 space-y-1.5 text-sm">
                <div><dt className="inline font-medium text-ink">Authority: </dt><dd className="inline text-ink-2">{t.authority || 'not declared'}</dd></div>
                <div><dt className="inline font-medium text-ink">Who can see it: </dt><dd className="inline text-ink-2">{t.access || 'not declared'}</dd></div>
              </dl>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {t.columns.map((c) => (
                  <Badge key={c.column} tone={c.category === 'unclassified' ? 'warn' : c.category === 'authentication' ? 'bad' : c.category === 'none' || c.category === 'technical' ? 'neutral' : 'accent'}>
                    {c.column} · {c.category}
                  </Badge>
                ))}
              </div>
              {t.stale.length > 0 && <p className="mt-2 text-xs text-warn">Declared but no longer in the schema: {t.stale.join(', ')}</p>}
            </div>
          );
        })()}
      </Panel>
    </div>
  );
}
