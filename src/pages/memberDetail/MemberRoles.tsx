import { Button, Field, Input, Panel, Badge, Skeleton } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { readFailed } from '@/lib/loadState';
import WhyList from '@/components/WhyList';
import { localTomorrow } from '@/lib/calendar';
import { useUntilDate } from '@/lib/useUntilDate';
import type { useMemberDetail } from './useMemberDetail';

type MemberPage = ReturnType<typeof useMemberDetail>;
type Props = Pick<MemberPage, 'unitLabel' | 'canManage' | 'isSelf' | 'rolesData' | 'until' | 'setUntil' | 'why'> & {
  records: NonNullable<MemberPage['data']>; grant: (roleId: string, unit: string) => Promise<void>; revoke: (roleId: string) => Promise<void>;
};

export function MemberRoles({ records, unitLabel, canManage, isSelf, rolesData, revoke, until, setUntil, grant, why }: Props) {
  const { untilRef, untilError, untilUnread, clearUntil } = useUntilDate();
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Held roles">{!records.roles.length ? <p className="text-sm text-ink-3">Only the default Marine role.</p> : <ul className="space-y-2">{records.roles.map((r) => <li key={`${r.unit_id}-${r.id}`} className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2"><span className="badge-dot" style={{ backgroundColor: r.color || '#6b7a8f' }} /><span className="text-ink">{r.name}</span><span className="text-xs text-ink-3">{unitLabel(r.unit_id)}</span>{r.expires_at ? <Badge tone="warn">until {new Date(r.expires_at).toLocaleDateString()}</Badge> : null}</span>{canManage && !isSelf && r.key !== 'unit-leader' && !(rolesData?.roles || []).find((x) => x.id === r.id)?.is_default && <Button size="xs" variant="ghost" onClick={() => revoke(r.id)}>Remove</Button>}</li>)}</ul>}</Panel>
      {canManage && !isSelf && <Panel title="Grant a role" subtitle="Only roles below your own position. A role applies at once, and they stay signed in."><Field label="Until" hint="optional: an acting billet or a leave period ends on its own" className="mb-3" error={untilError}><Input ref={untilRef} type="date" value={until} min={localTomorrow()} onChange={(e) => { clearUntil(); setUntil(e.target.value); }} /></Field><ul className="space-y-1.5">{(rolesData?.roles || []).filter((r) => records.detailUnits.includes(r.unit_id) && r.editable && !r.is_default && r.key !== 'unit-leader' && !records.roles.some((h) => h.id === r.id)).map((r) => <li key={r.id} className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2"><span className="badge-dot" style={{ backgroundColor: r.color || '#6b7a8f' }} /><span className="text-ink">{r.name}</span><span className="text-xs text-ink-3">{unitLabel(r.unit_id)}</span></span><Button size="xs" onClick={() => { if (!untilUnread()) void grant(r.id, r.unit_id); }}>Grant</Button></li>)}</ul></Panel>}
      <Panel title="Why can they?" subtitle="Every grant behind what they can do, in the units you manage" className="lg:col-span-2">{why.isPending ? <Skeleton className="h-24" /> : readFailed(why) ? <PartFailed error={why.error} retry={() => void why.refetch()} /> : <WhyList units={why.data?.units ?? []} />}</Panel>
    </div>
  );
}
