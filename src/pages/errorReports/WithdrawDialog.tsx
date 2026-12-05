import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import type { SnapshotSummary } from '../../../shared/errorReports';
import { errorKeys, day } from './shared';
import { useFocusBack } from './useFocusBack';

export function WithdrawDialog({ report, code, onClose, onDone }: { report: SnapshotSummary; code: string; onClose: () => void; onDone: () => void }) {
  useFocusBack();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      await api.withdrawErrorReport(report.id, reason);
      toast.success(`Withdrew the ${code} report of ${day(report.as_of)}.`);
      await qc.invalidateQueries({ queryKey: errorKeys.all });
      onDone();
    } catch (e) { setError(api.errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} size="sm" title={`Withdraw the report of ${day(report.as_of)}?`}
      description="For a report filed in error: the wrong file, day or unit. It is kept and shown as withdrawn, with your reason, and left out of every comparison."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={run}>Withdraw it</Button></>}>
      <Field label="Why" error={error} hint="Shown with the report to everyone who reads the series.">
        <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Filed against the wrong day; the report of 14 Oct replaces it." />
      </Field>
    </Dialog>
  );
}
