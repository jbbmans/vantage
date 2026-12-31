import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import type { SnapshotSummary } from '../../../shared/errorReports';
import { errorKeys, day } from './shared';
import { useFocusBack } from './useFocusBack';

/**
 * `onDone` says which report was withdrawn, and `onClose` which report's question is over. Both can come after the
 * dialog left the page: the series draws none once its last report is withdrawn, which can be before the reload is done.
 */
export function WithdrawDialog({ report, code, onClose, onDone }: { report: SnapshotSummary; code: string; onClose: (id: string) => void; onDone: (id: string) => void }) {
  useFocusBack();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [during, busy] = usePending();
  const [error, setError] = useState<string | null>(null);
  const run = () => during(async (here) => {
    setError(null);
    try {
      await api.withdrawErrorReport(report.id, reason);
      toast.success(`Withdrew the ${code} report of ${day(report.as_of)}.`);
      onDone(report.id);
      await qc.invalidateQueries({ queryKey: errorKeys.all });
      onClose(report.id);
    } catch (e) { if (here()) setError(api.fieldText(e, 'reason')); else toast.error(api.errorText(e)); }
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(report.id); }} size="sm" title={`Withdraw the report of ${day(report.as_of)}?`}
      description="For a report filed in error: the wrong file, day or unit. It is kept and shown as withdrawn, with your reason, and left out of every comparison."
      footer={<><Button variant="ghost" onClick={() => onClose(report.id)}>Cancel</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={run}>Withdraw it</Button></>}>
      <Field label="Why" error={error} hint="Shown with the report to everyone who reads the series.">
        <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Filed against the wrong day; the report of 14 Oct replaces it." />
      </Field>
    </Dialog>
  );
}
