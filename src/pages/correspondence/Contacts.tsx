import { PenLine, UserRound } from 'lucide-react';
import { Button, Badge, EmptyState, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { can, useIdentity, useContacts } from '@/lib/queries';
import { readFailed } from '@/lib/loadState';
import type * as api from '@/lib/api';
import { PERMISSIONS } from '../../../shared/permissions';

export function Contacts({ onNew, onEdit }: { onNew: () => void; onEdit: (contact: api.ContactRow) => void }) {
  const contacts = useContacts();
  const { data: identity } = useIdentity();
  // The same rule the server applies: the person who added it, or, for a shared contact, whoever manages records in its unit.
  const editable = (c: api.ContactRow) => c.owner_id === identity?.user.id || (c.visibility === 'unit' && Boolean(c.unit_id) && can(identity, PERMISSIONS.MANAGE_RECORDS, c.unit_id));
  if (contacts.isPending) return <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-14" />)}</div>;
  if (readFailed(contacts)) return <QueryFailure error={contacts.error} what="Contacts" onRetry={() => contacts.refetch()} />;
  if (!contacts.data?.length) {
    return <div className="card"><EmptyState icon={UserRound} title="No contacts yet" description="The people you correspond with, so a thread has somebody on the other end." action={<Button variant="primary" onClick={onNew}><UserRound className="h-4 w-4" />New contact</Button>} /></div>;
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {contacts.data.map((c) => (
        <div key={String(c.id)} className="card p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-md font-semibold text-ink">{String(c.name)}</p>
            {editable(c) && <Button size="xs" variant="ghost" onClick={() => onEdit(c)} aria-label={`Edit ${String(c.name)}`}><PenLine className="h-3.5 w-3.5" /></Button>}
          </div>
          {c.role || c.organization ? <p className="mt-0.5 text-xs text-ink-3">{[c.role, c.organization].filter(Boolean).join(' · ')}</p> : null}
          <div className="mt-2 space-y-0.5 text-xs text-ink-2">
            {c.email ? <p className="truncate">{String(c.email)}</p> : null}
            {c.phone ? <p>{String(c.phone)}</p> : null}
          </div>
          {c.visibility === 'private' && <Badge className="mt-2">Private</Badge>}
        </div>
      ))}
    </div>
  );
}
