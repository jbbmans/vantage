import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Blocks } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui/primitives';
import { useIdentity } from '@/lib/queries';
import { useModulesOff } from '@/lib/useNav';
import { moduleLabel, type ModuleId } from '../../shared/modules';

/**
 * A module's page (ADR-0079): the page itself where the person's own Unit Instance offers the module (or the service,
 * where it has not chosen), otherwise a card saying it is not offered here. Nothing in it was deleted: its records stay
 * on the record and in exports, and the page is back as soon as the module is offered again.
 */
export function ModuleGate({ id, children }: { id: ModuleId; children: ReactNode }) {
  const off = useModulesOff();
  return off.has(id) ? <NotOffered id={id} /> : <>{children}</>;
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
