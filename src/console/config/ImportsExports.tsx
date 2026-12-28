import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileUp } from 'lucide-react';
import { ScrollRegion } from '@/components/common';
import { Badge, Button, Panel, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import AccountImport from '@/components/AccountImport';
import * as api from '@/lib/api';
import { humanize } from '@/lib/utils';
import type { OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import type { ImportOutcome, ImportPlan } from '../../../shared/api/orgs';

const OUTCOME: Record<ImportOutcome, { label: string; tone: 'good' | 'accent' | 'neutral' | 'warn' }> = {
  add: { label: 'Adds', tone: 'good' }, restore: { label: 'Restores', tone: 'accent' }, exists: { label: 'Already here', tone: 'neutral' }, skip: { label: 'Skipped', tone: 'warn' },
};
const CONFIG_FILE_MAX = 2 * 1024 * 1024;

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return <li className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0 flex-1 basis-48"><span className="block text-sm font-medium text-ink">{title}</span><span className="block text-xs text-ink-3">{hint}</span></span>{children}</li>;
}

export function ImportsExports({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [file, setFile] = useState<{ name: string; body: unknown } | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  // Each file chosen gets a number; a plan that comes back for an earlier one is dropped.
  const picks = useRef(0);
  const slug = org.id.toLowerCase();
  const download = async (key: string, url: string, name: string) => {
    setBusy(key);
    try { const n = await withSudo(() => api.downloadFile(url, name)); toast.success(`Downloaded ${n}. The download is in the audit trail.`); }
    catch (e) { toast.error(api.errorText(e)); } finally { setBusy(''); }
  };
  const choose = async (picked: File | undefined) => {
    const pick = ++picks.current;
    setPlan(null); setFile(null);
    if (!picked) return;
    if (picked.size > CONFIG_FILE_MAX) { toast.error('A configuration file is 2 MB at most.'); return; }
    let body: unknown;
    try { body = JSON.parse(await picked.text()); } catch { if (pick === picks.current) toast.error('That file is not a Vantage configuration file.'); return; }
    if (pick !== picks.current) return;
    setFile({ name: picked.name, body });
    setBusy('plan');
    try { const planned = await withSudo(() => api.orgImportConfiguration(org.id, body, false)); if (pick === picks.current) setPlan(planned); }
    catch (e) { if (pick === picks.current) { toast.error(api.errorText(e)); setFile(null); } } finally { if (pick === picks.current) setBusy(''); }
  };
  const apply = async () => {
    if (!file) return;
    setBusy('apply');
    try {
      const done = await withSudo(() => api.orgImportConfiguration(org.id, file.body, true));
      toast.success(`Imported: ${done.counts.add} added, ${done.counts.restore} restored.`);
      setPlan(null); setFile(null); qc.invalidateQueries({ queryKey: ['org', org.id] });
    } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(''); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Exports" subtitle="Each download is recorded in the audit trail. None holds what Marines recorded: that is exported from a unit in the app, by those whose unit role allows it.">
        {!can('org.export') && !can('org.audit') ? <p className="text-sm text-ink-3">Your Unit Instance role exports nothing.</p> : (
          <ul className="divide-y divide-line">
            {can('org.export') && <>
              <Row title="Structure" hint="Units, unit roles, members and who holds which role. No EDIPI or sign-in details. JSON."><Button size="sm" loading={busy === 'structure'} onClick={() => download('structure', api.orgExportUrl(org.id), `vantage-${slug}.json`)}><Download className="h-4 w-4" />Structure</Button></Row>
              <Row title="Roster" hint="Each member’s units, billets and roles, for a spreadsheet. No EDIPI or email address. CSV."><Button size="sm" loading={busy === 'roster'} onClick={() => download('roster', api.orgRosterUrl(org.id), `vantage-${slug}-roster.csv`)}><Download className="h-4 w-4" />Roster</Button></Row>
              <Row title="Configuration" hint="Billets, duty types, training requirements, duty scoring versions and settings, to keep or to load into another Unit Instance. JSON."><Button size="sm" loading={busy === 'configuration'} onClick={() => download('configuration', api.orgConfigurationExportUrl(org.id), `vantage-${slug}-configuration.json`)}><Download className="h-4 w-4" />Configuration</Button></Row>
            </>}
            {can('org.audit') && <Row title="Audit trail" hint="Filtered by date, action or unit, as CSV or JSON."><Button size="sm" asChild><Link to={`/${org.id}/audit`}>Open the audit trail</Link></Button></Row>}
          </ul>
        )}
      </Panel>
      <Panel title="Imports" subtitle="Each one shows what it would do first, and changes nothing until you apply it.">
        {!can('org.members') && !can('org.personnel') && !can('org.config') ? <p className="text-sm text-ink-3">Your Unit Instance role imports nothing.</p> : (
          <ul className="divide-y divide-line">
            {can('org.members') && <Row title="Accounts" hint="A roster spreadsheet: one account and unit per Marine."><AccountImport orgId={org.id} onDone={() => qc.invalidateQueries({ queryKey: ['org', org.id] })} /></Row>}
            {can('org.personnel') && <Row title="Personnel feed" hint="The roster extract that keeps names, ranks and EAS dates current."><Button size="sm" asChild><Link to={`/${org.id}/personnel`}>Open the personnel feed</Link></Button></Row>}
            {can('org.config') && (
              <li className="py-2.5">
                <span className="block text-sm font-medium text-ink">Configuration</span>
                <span className="block text-xs text-ink-3">A configuration file exported from Vantage. It adds what is missing and never removes or renames what you have; anything naming a unit outside this Unit Instance is skipped.</span>
                <label className="mt-2 inline-flex cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm hover:border-line-strong focus-within:ring-2 focus-within:ring-accent">
                  <FileUp className="h-4 w-4" aria-hidden />{file ? file.name : 'Choose a configuration file'}
                  <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {busy === 'plan' && <Skeleton className="mt-2 h-16" />}
                {plan && (
                  <div className="mt-3 space-y-2" role="status" aria-label="Import plan">
                    <p className="text-sm text-ink">{plan.counts.add} to add · {plan.counts.restore} to restore · {plan.counts.exists} already here · {plan.counts.skip} skipped</p>
                    <ScrollRegion label="What the import would do" axis="y" className="max-h-56 overflow-y-auto"><ul className="space-y-1">{plan.lines.map((l, i) => <li key={i} className="flex items-start gap-2 text-xs"><Badge tone={OUTCOME[l.outcome].tone}>{OUTCOME[l.outcome].label}</Badge><span className="text-ink-2">{humanize(l.kind)}: {l.label}{l.reason ? <span className="text-ink-3"> ({l.reason})</span> : null}</span></li>)}</ul></ScrollRegion>
                    <span className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => { setPlan(null); setFile(null); }}>Cancel</Button><Button size="sm" variant="primary" disabled={!plan.counts.add && !plan.counts.restore} loading={busy === 'apply'} onClick={apply}>Apply</Button></span>
                  </div>
                )}
              </li>
            )}
          </ul>
        )}
      </Panel>
    </div>
  );
}
