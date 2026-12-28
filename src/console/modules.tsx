import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { ModuleEditor, type ModuleSource } from '@/components/ModuleEditor';
import * as api from '@/lib/api';
import { useIdentity } from '@/lib/queries';
import type { OrgSummary } from '@/lib/tenancy';
import { orgHistory, useOrgLatest } from './sections';

const SETTINGS = ['modules'] as const;

/**
 * The modules a Unit Instance offers its people (ADR-0079): each on, off, or left to follow the service. Its members see
 * the change at once; nothing in a module that is off is deleted. Vantage staff see it with its settings.
 */
export function Modules({ org }: { org: OrgSummary }) {
  const latest = useOrgLatest(org.id, SETTINGS);
  const { data: identity } = useIdentity();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['org', org.id, 'modules'], queryFn: () => api.orgModules(org.id) });
  if (isPending) return <Skeleton className="h-64" />;
  if (!data) return <Failed error={error} retry={() => refetch()} />;
  const source: ModuleSource = {
    choices: data.modules,
    save: (choices) => api.orgSetModules(org.id, choices),
    history: orgHistory(org.id, { setting: 'modules' }, org.permissions),
    latest: latest.data?.latest?.modules,
    follow: { off: identity?.instance?.modulesOff ?? [], whose: 'the service' },
    editable: org.permissions.includes('org.settings'),
    onChanged: () => { void refetch(); void latest.refetch(); },
    reach: org.short_name || org.name,
  };
  return <ModuleEditor source={source} subtitle="For your members. Each module follows what the service chose until you turn it on or off here." className="max-w-3xl" />;
}
