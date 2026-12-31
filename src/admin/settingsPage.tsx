import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Panel, Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { HistoryTable, InlineSetting, useHistoryRefresh } from '@/components/SettingHistory';
import { DraftNote, useDraftSetting } from '@/components/DraftBar';
import { platformDraftSource } from '@/components/SettingDraftBanner';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { keys } from '@/lib/queries';
import * as api from '@/lib/api';
import { useAdmin } from './useAdmin';
import { usePlatformCan } from './people';
import { platformHistory, usePlatformLatest } from './sections';
import { DEFAULT_REPORT_MARKING } from '../../shared/reportMarking';
import { SIGN_IN_MESSAGE_MAX } from '../../shared/messages';
import type { PlatformOverview } from '../../shared/api/platform';

const IDENTITY_SETTINGS = ['displayName', 'organizationName', 'reportMarking', 'signInMessage'] as const;

/**
 * The Settings page of the Vantage Administrator console: the service's names, the report handling line and the sign-in
 * message, each changed in place or drafted (ADR-0075), with every change to the service's settings below.
 */
export function RuntimeSettings() {
  const { data, isPending, error, refetch } = useAdmin('overview', api.platformOverview);
  const latest = usePlatformLatest(IDENTITY_SETTINGS);
  const mayChange = usePlatformCan();
  const toast = useToast(); const qc = useQueryClient();
  const refreshHistory = useHistoryRefresh();
  const draft = useDraftSetting(platformDraftSource);
  if (isPending) return <Skeleton className="h-64" />;
  if (!data?.runtime) return <Failed error={error} retry={() => refetch()} />;
  const last = latest.data?.latest ?? {};
  const note = (setting: string) => <DraftNote source={platformDraftSource} setting={setting} />;
  const save = (setting: (typeof IDENTITY_SETTINGS)[number], label: string) => async (value: string) => {
    const runtime = await withSudo(() => api.platformRuntime({ [setting]: value }));
    // What was saved shows at once, not the value before it until the page has been read again.
    qc.setQueryData<PlatformOverview>(['admin', 'overview'], (was) => was && { ...was, runtime });
    void qc.invalidateQueries({ queryKey: keys.me }); void refetch(); refreshHistory();
    toast.success(`${label} saved.`);
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Identity" subtitle="Save puts a change in force at once; Save as draft holds it until the drafts are published. Its history keeps what it replaced">
        <div className="divide-y divide-line">
          <InlineSetting label="Display name" hint="Shown on the sign-in page and in authenticator apps." value={data.runtime.displayName} maxLength={40} editable onSave={save('displayName', 'Display name')}
            onDraft={(v) => draft('displayName', v, 'Display name')} note={note('displayName')} lastChange={last.displayName} history={platformHistory({ setting: 'displayName' })} />
          <InlineSetting label="Organization name" hint="Shown in the app’s side bar before a unit is chosen; blank shows Workspace." value={data.runtime.organizationName ?? ''} maxLength={120} editable onSave={save('organizationName', 'Organization name')}
            onDraft={(v) => draft('organizationName', v, 'Organization name')} note={note('organizationName')} lastChange={last.organizationName} history={platformHistory({ setting: 'organizationName' })} />
          <InlineSetting label="Report handling line" hint="Printed at the top and foot of every report page and on every report file; use the wording your command approves." value={data.runtime.reportMarking || DEFAULT_REPORT_MARKING} maxLength={120} editable onSave={save('reportMarking', 'Report handling line')}
            onDraft={(v) => draft('reportMarking', v, 'Report handling line')} note={note('reportMarking')} lastChange={last.reportMarking} history={platformHistory({ setting: 'reportMarking' })} />
        </div>
      </Panel>
      <Panel title="Sign-in page" subtitle="Shown above the sign-in form to everyone, before they sign in, in the app and both consoles">
        <InlineSetting label="Sign-in message" hint={`Plain text, kept as typed with its line breaks: who the service is for, and where to get help. Up to ${SIGN_IN_MESSAGE_MAX} characters; blank shows none. For a message with an end, post an announcement.`}
          value={data.runtime.signInMessage ?? ''} multiline rows={4} maxLength={SIGN_IN_MESSAGE_MAX} emptyLabel="None" editable onSave={save('signInMessage', 'Sign-in message')}
          onDraft={(v) => draft('signInMessage', v, 'Sign-in message')} note={note('signInMessage')} lastChange={last.signInMessage} history={platformHistory({ setting: 'signInMessage' })} />
      </Panel>
      <Panel title="Elsewhere">
        <p className="text-sm text-ink-2">Announcements, with their start and end, are on <Link className="link" to="/announcements">Announcements</Link>. Self-registration, self-service Unit Instances, attachments, the MARADMIN feed and AI are on <Link className="link" to="/flags">Feature flags</Link>, beside the flags set when the service is deployed. File sizes, AI budgets and session controls are on <Link className="link" to="/limits">Limits</Link>. Maintenance, now or scheduled ahead, is on <Link className="link" to="/maintenance">Maintenance</Link>.</p>
      </Panel>
      <Panel title="Every change" subtitle="Settings, switches, metrics, AI, limits, announcements and scheduled maintenance, newest first" className="lg:col-span-2">
        <HistoryTable label="Platform settings history" {...platformHistory({}, mayChange)} />
      </Panel>
    </div>
  );
}
