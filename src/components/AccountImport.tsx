import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, UserPlus, Download } from 'lucide-react';
import { Button, Badge } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { Table } from '@/components/common';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { keys } from '@/lib/queries';
import { downloadText } from '@/lib/utils';
import { usePending } from '@/lib/useAct';
import * as api from '@/lib/api';
import { NO_VALUE } from '../../shared/metrics';
import type { AccountImport as AccountImportResult, AccountPlan } from '../../shared/api/orgs';

const TONE = { create: 'good', exists: 'neutral', error: 'bad' } as const;
const LABEL = { create: 'New', exists: 'Exists', error: 'Skipped' } as const;

/** Bring a roster of people into one organization: their accounts, the units named under its top unit, and their roles. */
export default function AccountImport({ orgId, onDone }: { orgId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<AccountPlan | null>(null);
  const [done, setDone] = useState<AccountImportResult | null>(null);
  const [during, reading] = usePending(open);
  // Making the accounts has a wait of its own, so a file read late does not end it.
  const [makeDuring, applying] = usePending(open);
  // The file the dialog is about: another may be chosen while one is still being read.
  const chosen = useRef<File | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();

  const reset = () => { setFile(null); setPlan(null); setDone(null); setDownloaded(false); };
  const preview = (f: File) => during(async (here) => {
    chosen.current = f;
    setFile(f); setPlan(null); setDone(null);
    try { const read = await withSudo(() => api.orgImportAccounts(orgId, f, false)); if (here() && chosen.current === f) setPlan(read); } catch (e) { toast.error(api.errorText(e)); }
  });
  const apply = () => makeDuring(async () => {
    if (!file) return;
    try {
      const result = await withSudo(() => api.orgImportAccounts(orgId, file, true));
      setDone(result);
      toast.success(`${result.created} ${result.created === 1 ? 'account' : 'accounts'} created.`);
      qc.invalidateQueries({ queryKey: keys.team }); qc.invalidateQueries({ queryKey: keys.me }); onDone();
    } catch (e) { toast.error(api.errorText(e)); }
  });

  const unsaved = downloaded ? 0 : done?.generated?.length ?? 0;
  const leave = () => { setAsking(false); setOpen(false); reset(); };
  // The passwords made here are in this dialog and nowhere else: it stays open while the accounts are being made, and
  // every way out of it asks once before it drops passwords nobody has downloaded.
  const close = () => { if (applying) return; if (unsaved) setAsking(true); else leave(); };

  const shown = done || plan;
  return (
    <>
      <Button size="sm" onClick={() => { reset(); setOpen(true); }}><FileSpreadsheet className="h-3.5 w-3.5" />Import accounts</Button>
      <Dialog
        open={open}
        onOpenChange={(o) => { if (!o) close(); }}
        size="xl"
        title={done ? 'Accounts created' : 'Import accounts from a roster'}
        description={done ? 'Each person signs in with their temporary password and is asked to choose their own.' : 'An .xlsx or .csv with a header row. Username, First Name and Last Name are required; Rank, Command, Team, Email, Temporary Password, Role and Billet are used when present. Nothing is written until you confirm.'}
        footer={done
          ? <Button variant="primary" onClick={close}>Done</Button>
          : <><Button variant="ghost" disabled={applying} onClick={close}>Cancel</Button><Button variant="primary" disabled={!plan || !plan.counts.create} loading={applying} onClick={apply}><UserPlus className="h-4 w-4" />{plan ? `Create ${plan.counts.create} ${plan.counts.create === 1 ? 'account' : 'accounts'}` : 'Create accounts'}</Button></>}
      >
        {!done && (
          // The hidden input is the drop zone's only Tab stop, so the zone itself shows where the keyboard is. It keeps no
          // path, so a corrected file under the same name is read when it is chosen again.
          <label className="mb-4 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line px-4 py-6 text-center text-sm hover:border-accent has-[:focus-visible]:border-accent has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent">
            <FileSpreadsheet className="h-5 w-5 text-ink-3" />
            <span className="font-medium text-ink">{file ? file.name : 'Choose a roster file'}</span>
            <span className="text-xs text-ink-3">{reading && !plan ? 'Reading…' : '.xlsx or .csv, up to 500 people'}</span>
            <input type="file" aria-label="Choose a roster file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" disabled={applying} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void preview(f); }} />
          </label>
        )}
        {shown && (
          <>
            <p className="mb-3 text-sm text-ink-2">
              {done ? <><strong className="text-ink">{done.created}</strong> created</> : <><strong className="text-ink">{shown.counts.create}</strong> to create</>}
              {shown.counts.exists ? <> · {shown.counts.exists} already exist</> : null}
              {shown.counts.error ? <> · <span className="text-bad">{shown.counts.error} skipped</span></> : null}
              {shown.counts.new_units ? <> · {shown.counts.new_units} new {shown.counts.new_units === 1 ? 'unit' : 'units'}: {shown.units.filter((u) => !u.exists).map((u) => u.parent ? `${u.parent} › ${u.name}` : u.name).join(', ')}</> : null}
            </p>
            {done?.generated?.length ? (
              <div className="mb-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
                <p className="font-medium text-ink">{done.generated.length} {done.generated.length === 1 ? 'row had' : 'rows had'} no temporary password, so one was made. It is shown only now.</p>
                <Button size="xs" className="mt-2" onClick={() => { downloadText('vantage-temporary-passwords.csv', ['username,temporary_password', ...done.generated!.map((g) => `${g.username},${g.password}`)].join('\n'), 'text/csv'); setDownloaded(true); }}><Download className="h-3 w-3" />Download them</Button>
              </div>
            ) : null}
            {done?.withheld?.length ? (
              <div role="status" className="mb-3 rounded-md border border-line bg-surface-2 px-3 py-2 text-sm">
                <p className="font-medium text-ink">{done.withheld.length} {done.withheld.length === 1 ? 'role that reads records was' : 'roles that read records were'} held back.</p>
                <p className="mt-1 text-ink-2">You created these accounts, and they haven’t signed in with their own CAC or the organization’s sign-in yet. Another Unit Manager or the chain of command can grant the role: {done.withheld.map((w) => `@${w.username} (${w.role})`).join(', ')}.</p>
              </div>
            ) : null}
            <div className="card" style={{ overflow: 'hidden' }}>
              <Table label="Accounts imported" minWidth={760} head={<><th className="w-12">Row</th><th>Marine</th><th className="w-48">Unit</th><th className="w-36">Role</th><th className="w-24">Status</th></>}>
                {shown.accounts.map((a) => (
                  <tr key={a.line}>
                    <td className="fig text-ink-3">{a.line}</td>
                    <td><span className="block font-medium text-ink">{a.rank_id || ''} {a.name}</span><span className="block text-xs text-ink-3">@{a.username}</span>
                      {[...a.problems, ...a.warnings].map((p) => <span key={p} className={`block text-xs ${a.problems.includes(p) ? 'text-bad' : 'text-warn'}`}>{p}</span>)}</td>
                    <td className="text-xs text-ink-2">{[a.command, a.team].filter(Boolean).join(' › ') || NO_VALUE}{a.billet ? <span className="block text-ink-3">{a.billet}</span> : null}</td>
                    <td className="text-sm">{a.role}</td>
                    <td><Badge tone={TONE[a.status]}>{done && a.status === 'create' ? 'Created' : LABEL[a.status]}</Badge></td>
                  </tr>
                ))}
              </Table>
            </div>
          </>
        )}
      </Dialog>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Close without the temporary passwords?" confirmLabel="Close without them" onConfirm={leave}
        body={`${unsaved === 1 ? 'One temporary password was' : `${unsaved} temporary passwords were`} made and not downloaded. ${unsaved === 1 ? 'It is' : 'They are'} shown only now, and Vantage cannot show ${unsaved === 1 ? 'it' : 'them'} again.`} />
    </>
  );
}
