import { Button, Input, Select, Field } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { can } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import type { Queue } from './useQueue';

export function SaveViewDialog({ saveViewOpen, savingView, setSaveViewOpen, viewName, setViewName, saveCurrentView, identity, shareViewUnit, setShareViewUnit }:
  Pick<Queue, 'saveViewOpen' | 'savingView' | 'setSaveViewOpen' | 'viewName' | 'setViewName' | 'identity' | 'shareViewUnit' | 'setShareViewUnit'>
  & { saveCurrentView: () => Promise<void> }) {
  return (
    <Dialog
      open={saveViewOpen} onOpenChange={(open) => { if (!savingView) setSaveViewOpen(open); }} title="Save this view" size="sm"
      description="Filters, sort and search are stored under a name you can come back to."
      footer={<><Button variant="ghost" disabled={savingView} onClick={() => setSaveViewOpen(false)}>Cancel</Button><Button variant="primary" loading={savingView} disabled={!viewName.trim()} onClick={saveCurrentView}>Save view</Button></>}
    >
      <Field label="Name"><Input autoFocus value={viewName} disabled={savingView} maxLength={80} onChange={(e) => setViewName(e.target.value)} placeholder="Overdue and unclaimed" /></Field>
      {identity && identity.memberships.length > 0 && <Field label="Share this view"><Select value={shareViewUnit} disabled={savingView} onValueChange={setShareViewUnit}
        options={[{ value: '', label: 'Only me' }, ...identity.memberships.filter((membership) => can(identity, PERMISSIONS.CREATE_SHARED_WORK, membership.unit_id)).map((membership) => ({ value: membership.unit_id, label: membership.unit_short || membership.unit_name }))]} /></Field>}
    </Dialog>
  );
}
