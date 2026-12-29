import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { TodayLayoutPanel, type TodayLayoutSource } from '@/components/TodayLayoutEditor';
import * as api from '@/lib/api';
import { useIdentity } from '@/lib/queries';
import type { OrgSummary } from '@/lib/tenancy';
import { orgHistory, useOrgLatest } from './sections';
import { effectiveTodayLayout } from '../../shared/todayLayout';

const SETTINGS = ['todayLayout'] as const;

/**
 * The Unit Instance's layout of Today (ADR-0080): what its members see where they have not arranged their own, or the
 * service's while it follows. A setting with a history; Vantage staff see it with the Unit Instance's settings.
 */
export function TodayPage({ org }: { org: OrgSummary }) {
  const latest = useOrgLatest(org.id, SETTINGS);
  const { data: identity } = useIdentity();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['org', org.id, 'today-layout'], queryFn: () => api.orgTodayLayout(org.id) });
  if (isPending || !identity) return <Skeleton className="h-64" />;
  if (!data) return <Failed error={error} retry={() => refetch()} />;
  const service = identity.instance.todayLayout;
  const source: TodayLayoutSource = {
    saved: data.layout,
    follow: { layout: effectiveTodayLayout(null, null, service), whose: service ? 'the service’s' : 'Vantage’s' },
    save: (layout) => api.orgSetTodayLayout(org.id, layout),
    history: orgHistory(org.id, { setting: 'todayLayout' }, org.permissions),
    latest: latest.data?.latest?.todayLayout,
    editable: org.permissions.includes('org.settings'),
    onChanged: () => { void refetch(); void latest.refetch(); },
    subtitle: 'For your members who have not arranged their own Today.',
  };
  // Each Unit Instance's own, so an arrangement not saved in one is never offered for another.
  return <TodayLayoutPanel key={org.id} source={source} />;
}
