import { useEffect, useId } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PageHeader, Tabs, TabPanel, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { useParam } from '@/components/common';
import { keys, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { Profile } from './settings/Profile';
import { Security } from './settings/Security';
import { ActivityTab } from './settings/ActivityTab';
import { Appearance } from './settings/Appearance';
import { NotificationsTab } from './settings/NotificationsTab';
import { DataTab } from './settings/DataTab';

const SECTIONS = [{ value: 'profile', label: 'Profile' }, { value: 'security', label: 'Security' }, { value: 'activity', label: 'Your activity' }, { value: 'appearance', label: 'Appearance' }, { value: 'notifications', label: 'Notifications' }, { value: 'data', label: 'Your data' }];

export default function Settings() {
  const { data: identity } = useIdentity();
  const panel = useId();
  const [tab, setTab] = useParam('tab', 'profile');
  const [verify] = useParam('verify');
  const toast = useToast(); const qc = useQueryClient();
  useEffect(() => { if (verify) api.emailConfirm(verify).then((r) => { toast.success(`Email confirmed: ${r.email}`); qc.invalidateQueries({ queryKey: keys.me }); window.history.replaceState(null, '', '/settings?tab=profile'); }).catch((e) => toast.error(api.errorText(e))); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verify]);
  // The weekly digest was a tab of its own, and is now part of Notifications: an old link to it lands there.
  useEffect(() => { if (tab === 'digest') setTab('notifications'); }, [tab, setTab]);
  // An address naming no section opens Profile, rather than an empty page under no tab.
  const asked = tab === 'digest' ? 'notifications' : tab;
  const shown = SECTIONS.some((t) => t.value === asked) ? asked : 'profile';
  if (!identity) return <Skeleton className="h-64" />;
  return (
    <div className="page page-narrow">
      {/* The page is Settings, as the menu and the tab name it; whose settings they are is the line beneath. */}
      <PageHeader eyebrow="Settings" title="Settings" lede={`${identity.user.first_name} ${identity.user.last_name} · @${identity.user.username}${identity.user.rank ? ` · ${identity.user.rank.name}` : ''}`} />
      {identity.user.must_change_password ? <div className="mb-4 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink">You signed in with a temporary password. Set a new one under Security before doing anything else.</div> : null}
      <Tabs value={shown} onChange={setTab} className="mb-4" label="Settings sections" panel={panel} tabs={SECTIONS} />
      <TabPanel id={panel} value={shown}>
        {shown === 'profile' && <Profile />}
        {shown === 'security' && <Security />}
        {shown === 'activity' && <ActivityTab />}
        {shown === 'appearance' && <Appearance />}
        {shown === 'notifications' && <NotificationsTab />}
        {shown === 'data' && <DataTab />}
      </TabPanel>
    </div>
  );
}
