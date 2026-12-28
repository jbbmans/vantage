import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { Button, Field, NumberInput, Panel, Select, Skeleton, Switch } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import type { OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import type { PeriodKey } from '../../../shared/metrics';
import { useAct } from '@/lib/useAct';
import { Failed, orgHistory, useOrgLatest } from '../sections';
import { HistoryDisclosure, LastChanged, useHistoryRefresh } from '@/components/SettingHistory';
import { DraftNote } from '@/components/DraftBar';
import { orgDraftSource, useDraftsRefresh } from '@/components/SettingDraftBanner';
import { useConfiguration } from './common';

const WORK_SETTINGS = ['claimExpiryHours', 'resolveBySecondPerson', 'reportPeriod'] as const;

export function WorkAndReports({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const act = useAct();
  const { data, isPending, error, refetch } = useConfiguration(org.id);
  const latest = useOrgLatest(org.id, WORK_SETTINGS);
  const refreshHistory = useHistoryRefresh();
  const drafts = orgDraftSource(org.id);
  const refreshDrafts = useDraftsRefresh();
  const [hours, setHours] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodKey | null>(null);
  const [second, setSecond] = useState<boolean | null>(null);
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  const limit = data.limits.claimExpiryHours;
  const shownHours = hours ?? String(data.settings.work.claimExpiryHours);
  const shownPeriod = period ?? data.settings.reports.defaultPeriod;
  const shownSecond = second ?? data.settings.work.resolveBySecondPerson;
  const n = Number(shownHours);
  const valid = Number.isInteger(n) && n >= limit.min && n <= limit.max;
  // Each panel saves its own setting and leaves the other's unsaved change as it is.
  const save = (body: unknown, label: string, saved: () => void) => act(label, () => api.orgSaveUnitSettings(org.id, body), () => { saved(); qc.invalidateQueries({ queryKey: ['org', org.id] }); refreshHistory(); });
  // Or holds it as a draft until the drafts are published together (ADR-0075).
  const draft = (setting: string, value: unknown, saved: () => void) => act('Drafted. Publish it from the bar at the top.', () => drafts.put(setting, value), () => { saved(); refreshDrafts(); });
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Work queue" subtitle="The documents your units work from a queue, financial management work among them.">
        <Field label="A claim lapses after" hint={`hours untouched: ${limit.min} to ${limit.max}; ${limit.default} unless you change it`} error={valid ? null : `Between ${limit.min} and ${limit.max} hours.`}>
          <NumberInput min={limit.min} max={limit.max} disabled={!can('org.config')} value={shownHours} onChange={(e) => setHours(e.target.value)} className="w-28" />
        </Field>
        <p className="mt-2 text-xs text-ink-3">When nobody touches a claimed document for this long, the claim is released and the document goes back to the queue, so the work does not wait on someone who has moved on. The document history and the audit trail record it.</p>
        {can('org.config') && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" disabled={!valid || n === data.settings.work.claimExpiryHours} onClick={() => save({ work: { claimExpiryHours: n } }, 'Saved. The next sweep uses it.', () => setHours(null))}><Save className="h-4 w-4" />Save</Button>
            <Button disabled={!valid || n === data.settings.work.claimExpiryHours} onClick={() => draft('claimExpiryHours', n, () => setHours(null))}>Save as draft</Button>
          </div>
        )}
        <DraftNote source={drafts} setting="claimExpiryHours" />
        <LastChanged change={latest.data?.latest.claimExpiryHours} className="mt-3 text-xs text-ink-3" />
        <HistoryDisclosure subject="How long a claim holds" {...orgHistory(org.id, { setting: 'claimExpiryHours' }, org.permissions)} />
      </Panel>
      <Panel title="Who resolves a document" subtitle="The documents that follow a procedure and close on a verified outcome.">
        <Switch checked={shownSecond} disabled={!can('org.config')} onChange={setSecond} label="A second person resolves a verified document"
          description="On, whoever verified a document’s outcome cannot also resolve it: another analyst who may resolve work checks it and closes it. Off, the same person may." />
        <p className="mt-2 text-xs text-ink-3">It is on unless you turn it off. Either way, a document resolved by the person who verified it says so on the document, in its history and in the audit trail, and turning this back on does not unsay it. It applies to work a unit shares, not to anyone’s own list.</p>
        {can('org.config') && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" disabled={shownSecond === data.settings.work.resolveBySecondPerson} onClick={() => save({ work: { resolveBySecondPerson: shownSecond } }, shownSecond ? 'Saved. A second person resolves from now on.' : 'Saved. The person who verified a document may resolve it, and the document will say so.', () => setSecond(null))}><Save className="h-4 w-4" />Save</Button>
            <Button disabled={shownSecond === data.settings.work.resolveBySecondPerson} onClick={() => draft('resolveBySecondPerson', shownSecond, () => setSecond(null))}>Save as draft</Button>
          </div>
        )}
        <DraftNote source={drafts} setting="resolveBySecondPerson" />
        <LastChanged change={latest.data?.latest.resolveBySecondPerson} className="mt-3 text-xs text-ink-3" />
        <HistoryDisclosure subject="Who resolves a verified document" {...orgHistory(org.id, { setting: 'resolveBySecondPerson' }, org.permissions)} />
      </Panel>
      <Panel title="Reports" subtitle="Where Reports and Records open for your Marines.">
        <Field label="Default period"><Select value={shownPeriod} disabled={!can('org.config')} onValueChange={(v) => setPeriod(v as PeriodKey)} options={data.catalog.periods.map((p) => ({ value: p.value, label: p.label }))} /></Field>
        <p className="mt-2 text-xs text-ink-3">For the members whose primary unit is in this Unit Instance, until they choose a period themselves. It decides where a page opens, never what anyone can see.</p>
        {can('org.config') && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" disabled={shownPeriod === data.settings.reports.defaultPeriod} onClick={() => save({ reports: { defaultPeriod: shownPeriod } }, 'Saved.', () => setPeriod(null))}><Save className="h-4 w-4" />Save</Button>
            <Button disabled={shownPeriod === data.settings.reports.defaultPeriod} onClick={() => draft('reportPeriod', shownPeriod, () => setPeriod(null))}>Save as draft</Button>
          </div>
        )}
        <DraftNote source={drafts} setting="reportPeriod" />
        <LastChanged change={latest.data?.latest.reportPeriod} className="mt-3 text-xs text-ink-3" />
        <HistoryDisclosure subject="Default report period" {...orgHistory(org.id, { setting: 'reportPeriod' }, org.permissions)} />
      </Panel>
      {!can('org.config') && <p className="text-xs text-ink-3 lg:col-span-2">Your Unit Instance role shows these settings; a Unit Manager changes them.</p>}
    </div>
  );
}
