import { Panel, Skeleton } from '@/components/ui/primitives';
import { readFailed } from '@/lib/loadState';
import { fileLimit } from '../../../shared/attachments';
import { useConfiguration } from './common';

/** What Vantage decides for every Unit Instance, so a Unit Manager sees where their own settings stop. */
export function EnterpriseControlsPanel({ orgId }: { orgId: string }) {
  const { data, error } = useConfiguration(orgId);
  if (readFailed({ data, error })) return null;
  if (!data) return <Skeleton className="h-40" />;
  const e = data.enterprise;
  const onOff = (b: boolean) => (b ? 'On' : 'Off');
  const rows: Array<[string, string]> = [
    ['Vantage version', e.version],
    ['CAC sign-in', e.signIn.cacRequired ? 'Required' : onOff(e.signIn.cac)],
    ['Organization sign-in', onOff(e.signIn.organizationSignIn)],
    ['Passwords', e.signIn.passwords ? 'Accepted' : 'Not accepted'],
    ['Idle sign-out', `${e.sessions.idleMinutes} min, ${e.sessions.staffIdleMinutes} min for Vantage staff`],
    ['Longest session', `${e.sessions.absoluteHours} hours`],
    ['Confirm again for sensitive changes', `every ${e.sessions.reconfirmMinutes} min`],
    ['Attachments', e.attachments.enabled ? `Up to ${fileLimit(e.attachments.maxBytes)}, ${e.attachments.types} file types` : 'Off'],
    ['Audit trail', `${e.audit.tamperEvident ? 'Tamper-evident, always on' : 'Always on'}${e.audit.forwarded ? ', copied to the enterprise log' : ''}`],
    ['AI assistance', onOff(e.features.ai)],
    ['Email', onOff(e.features.email)],
    ['MARADMIN feed', onOff(e.features.maradmins)],
  ];
  return (
    <Panel title="Set by Vantage" subtitle="These apply to every Unit Instance. Vantage Administrators set them; no Unit Instance role changes them.">
      <dl className="space-y-1.5 text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-ink-3">{k}</dt><dd className="text-right text-ink">{v}</dd></div>)}</dl>
    </Panel>
  );
}
