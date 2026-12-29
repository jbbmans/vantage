import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserMinus, UserPlus } from 'lucide-react';
import { Badge, Button, Field, Select, Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Failed } from '@/components/Failed';
import { withSudo } from '@/components/SudoDialog';
import { readFailed } from '@/lib/loadState';
import { useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { personName, type OrgListing, type PlatformAccount } from '@/lib/tenancy';
import { ORG_ROLES, type UnitManagerRole } from '../../../shared/permissions';
import { useAct, usePendingAct } from '@/lib/useAct';
import { AccountPicker } from './AccountPicker';

/**
 * Unit Manager assignment (ADR-0010 §5): a Vantage Administrator adds and removes Lead Unit Managers and
 * Unit Managers in any Unit Instance, never themselves, members of it only, and its Lead Unit Managers are told each time.
 */
export function Managers({ org, onClose, onDone }: { org: OrgListing | null; onClose: () => void; onDone: () => void }) {
  const act = useAct();
  const [send, sending] = usePendingAct(Boolean(org));
  const { data: identity } = useIdentity();
  const [who, setWho] = useState<PlatformAccount | null>(null);
  const [role, setRole] = useState<UnitManagerRole>('admin');
  const holders = useQuery({ queryKey: ['admin', 'org-managers', org?.id], queryFn: () => withSudo(() => api.platformOrg(org!.id)), enabled: Boolean(org), retry: false });
  const managers = (holders.data?.roles ?? []).filter((h) => h.role === 'owner' || h.role === 'admin');
  const close = () => { setWho(null); setRole('admin'); onClose(); };
  const changed = () => { holders.refetch(); onDone(); };
  const self = who?.id === identity?.user.id;
  return (
    <Dialog open={Boolean(org)} onOpenChange={(o) => { if (!o) close(); }} title={`Unit Managers of ${org?.name}`} size="md"
      description="Add or remove a Lead Unit Manager or Unit Manager, never yourself. Only members of the Unit Instance can hold one. Its Lead Unit Managers are told each time, and it is in both audit trails."
      footer={<Button variant="ghost" onClick={close}>Done</Button>}>
      <div className="space-y-4">
        {holders.isPending ? <Skeleton className="h-20" /> : readFailed(holders) ? <Failed error={holders.error} retry={() => holders.refetch()} /> : !managers.length ? <p className="text-sm text-ink-3">No Lead Unit Manager or Unit Manager.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {managers.map((h) => (
              <li key={`${h.user_id}:${h.role}`} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span><span className="font-medium text-ink">{personName(h)}</span> <span className="text-ink-3">{ORG_ROLES[h.role].label}</span>{!h.member && <Badge tone="warn" className="ml-1" title="Not a member of the Unit Instance, so the role confers nothing">not a member</Badge>}</span>
                {h.user_id !== identity?.user.id && <Button size="xs" variant="ghost" onClick={() => act(`${personName(h)} is no longer ${ORG_ROLES[h.role].label}.`, () => api.platformRemoveManager(org!.id, h.user_id, h.role as UnitManagerRole), changed)}><UserMinus className="h-3 w-3" />Remove</Button>}
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-2">
          <AccountPicker value={who} onChange={setWho} label="Add someone" />
          <div className="flex items-end gap-2">
            <Field label="Role" className="flex-1"><Select value={role} onValueChange={(v) => setRole(v as UnitManagerRole)} options={[{ value: 'admin', label: ORG_ROLES.admin.label }, { value: 'owner', label: ORG_ROLES.owner.label }]} /></Field>
            <Button variant="primary" loading={sending} disabled={!who || self} onClick={async () => { if (!org || !who) return; const r = await send(`${personName(who)} is ${ORG_ROLES[role].label} of ${org.name}.`, () => api.platformAssignManager(org.id, who.id, role), changed); if (r) setWho(null); }}><UserPlus className="h-4 w-4" />Assign</Button>
          </div>
          {self && <p className="text-xs text-warn">You never assign yourself a Unit Instance role. Another Vantage Administrator, or its Lead Unit Managers, does.</p>}
        </div>
      </div>
    </Dialog>
  );
}
