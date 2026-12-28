import { useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Blocks } from 'lucide-react';
import { Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { useIdentity } from '@/lib/queries';
import { useModulesOff } from '@/lib/useNav';
import { moduleLabel, type ModuleId } from '../../shared/modules';

/** The modules whose records open on the module's own page, from the ?open= that a timeline entry or a notification carries. */
const OPENS_RECORDS: ReadonlySet<ModuleId> = new Set<ModuleId>(['awards', 'training', 'counseling', 'duty']);

/**
 * A module's page (ADR-0079): the page itself where the person's own Unit Instance offers the module (or the service,
 * where it has not chosen), otherwise a card saying it is not offered here. Nothing in it was deleted: its records stay
 * on the record and in exports, and the page is back as soon as the module is offered again.
 *
 * A link to one record still opens it: a switch decides what is offered, not who may read what. The page then shows that
 * record over the same card (OnlyItsRecord), never its own list and controls. It stays once it has come that way, since
 * what the record offers (correcting a duty, moving an award) closes the record before its own form opens.
 */
export function ModuleGate({ id, children }: { id: ModuleId; children: ReactNode }) {
  const off = useModulesOff();
  const [params] = useSearchParams();
  const linked = OPENS_RECORDS.has(id) && Boolean(params.get('open'));
  const [cameFor, setCameFor] = useState<ModuleId | null>(null);
  if (linked && cameFor !== id) setCameFor(id);
  return off.has(id) && !linked && cameFor !== id ? <NotOffered id={id} /> : <>{children}</>;
}

/** What stands behind a record opened from a link while its module is off: the card, once the record is found or is not. */
export function OnlyItsRecord({ id, opening }: { id: ModuleId; opening: boolean }) {
  return opening ? <Skeleton className="mx-auto h-48 max-w-md" /> : <NotOffered id={id} />;
}

function NotOffered({ id }: { id: ModuleId }) {
  const navigate = useNavigate();
  const { data: identity } = useIdentity();
  const label = moduleLabel(id);
  const whose = identity?.unitDefaults?.modules?.[id] === false ? 'your Unit Instance' : 'this service';
  return (
    <div className="mx-auto max-w-md" data-module-off={id}>
      <h1 className="sr-only">{label}</h1>
      <div className="card">
        <EmptyState icon={Blocks} title={`${label} is not offered here`}
          description={`It is turned off for ${whose}. Nothing in it was deleted: what you recorded stays on your record and in your exports, and this page is back when it is turned on again. Your Unit Managers can turn it on.`}
          action={<Button variant="primary" onClick={() => navigate('/')}>Back to Today</Button>} />
      </div>
    </div>
  );
}
