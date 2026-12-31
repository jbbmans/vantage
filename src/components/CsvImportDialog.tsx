import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FileUp, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Badge, Select } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { parseCsvText, guessMapping, applyMapping, ACTIVITY_CSV_COLUMNS, MAX_IMPORT_ROWS } from '../../shared/csv';
import { formatTimeframe } from '../../shared/timeframe';
import * as api from '@/lib/api';
import { invalidateRecords, useActivityImportScreen, useIdentity } from '@/lib/queries';
import { ScrollRegion, Table } from '@/components/common';
import { usePending } from '@/lib/useAct';
import { placeName } from '@/config/nav';
import type { ActivityImportResult } from '../../shared/api/records';
import type { ActivityImportScreen, ImportScreenRow } from '../../shared/recordLists';

/** A figure the server takes: a number a file wrote that is not one (too large to hold) screens as none. */
const finite = (n: number | null) => (n != null && Number.isFinite(n) ? n : null);
const NOTHING_SCREENED: ActivityImportScreen = { updates: [], exact: [], near: [] };

export default function CsvImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const screen = useActivityImportScreen();
  const runScreen = screen.mutate;
  const [parsed, setParsed] = useState<{ columns: string[]; rows: Array<Record<string, string>>; name: string } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [visibility, setVisibility] = useState<'private' | 'unit' | 'keep'>('keep');
  const [skipDupes, setSkipDupes] = useState(true);
  const [during, busy] = usePending(open);
  const [reading] = usePending(open);
  const [error, setError] = useState('');
  // What an import that brought in rows reading like awards or training did, kept on screen so the way to them is not lost.
  const [done, setDone] = useState<ActivityImportResult | null>(null);
  const doneButton = useRef<HTMLButtonElement | null>(null);
  // Each opening starts from no file, however the last one was closed.
  useEffect(() => { if (!open) { setDone(null); setParsed(null); setError(''); } }, [open]);
  // The import button that held focus is gone; the dialog would otherwise take focus back to itself after it.
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => doneButton.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [done]);

  const load = (file: File) => reading(async (here) => {
    setError('');
    try {
      const text = await file.text();
      if (!here()) return;
      const delimiter = file.name.toLowerCase().endsWith('.tsv') || (text.split('\n')[0] || '').includes('\t') ? '\t' : ',';
      const p = parseCsvText(text, delimiter);
      if (!p.rows.length) { setError('That file has a header but no rows.'); return; }
      if (p.rows.length > MAX_IMPORT_ROWS) { setError(`Imports are limited to ${MAX_IMPORT_ROWS} rows per file. Split it and import in batches.`); return; }
      setParsed({ ...p, name: file.name });
      setMapping(guessMapping(p.columns));
    } catch (e) { if (here()) setError((e as Error).message); }
  });

  // An entry may be saved with no date, and an export holds it with its Date empty: it comes back so, and the preview says it.
  // Rows are not corrected here, so a time or an end date with no date is said beside its row, before anything is sent.
  const mapped = useMemo(() => (parsed ? applyMapping(parsed.rows, mapping, { undated: true, checkUndated: true }) : null), [parsed, mapping]);
  const undated = mapped ? mapped.records.filter((r) => !r.date).length : 0;
  // The rows are screened on the server against the reader's own entries, as the import itself judges them: which
  // update an entry by its Vantage ID, and which repeat one. Only what a duplicate is judged by is sent.
  const screenRows = useMemo<ImportScreenRow[] | null>(() => mapped && mapped.records.map((r, index) => ({
    index, id: r.id ? r.id.slice(0, 100) : null, title: r.title.slice(0, 2000), date: r.date || null, start_time: r.start_time || null, dollar_amount: finite(r.dollar_amount), quantity: finite(r.quantity),
  })), [mapped]);
  useEffect(() => { if (screenRows?.length) runScreen(screenRows); }, [screenRows, runScreen]);
  // The answer for these rows, not for a mapping since changed.
  const screened = screenRows && !screenRows.length ? NOTHING_SCREENED : screen.data && screen.variables === screenRows ? screen.data : null;
  const screenFailed = Boolean(screenRows?.length) && screen.isError && screen.variables === screenRows;

  const preview = useMemo(() => {
    if (!mapped || !screened) return null;
    const prior = new Map(screened.updates.map((u) => [u.index, u]));
    const withVisibility = mapped.records.map((r, i) => {
      const was = prior.get(i);
      const vis = visibility !== 'keep' ? visibility : r.visibility === 'unit' || r.visibility === 'private' ? r.visibility : was?.visibility || 'private';
      return { ...r, visibility: vis, unit_id: was ? was.unit_id : identity?.homeUnitId || null };
    });
    const exact = new Set(screened.exact);
    const updates = withVisibility.filter((_, i) => prior.has(i));
    const fresh = withVisibility.filter((_, i) => !prior.has(i));
    // An exact repeat is skipped when asked, and a near one is named beside the entry it looks like, but kept.
    const clean = withVisibility.filter((_, i) => !prior.has(i) && !exact.has(i));
    const similar = screened.near.map((n) => ({ row: mapped.records[n.index], match: n.match }));
    return { updates, fresh, clean, similar, exact: exact.size };
  }, [mapped, screened, visibility, identity?.homeUnitId]);

  const run = async () => {
    if (!preview) return;
    const rows = [...preview.updates, ...(skipDupes ? preview.clean : preview.fresh)];
    if (!rows.length) { toast.error('Nothing to import after screening.'); return; }
    await during(async (here) => {
      try {
        const result = await api.importActivities(rows);
        invalidateRecords(qc, 'activities');
        toast.success(`Imported ${result.created} new, updated ${result.updated}${result.duplicates ? `, skipped ${result.duplicates} exact duplicates` : ''}.`);
        // Closed since, and perhaps opened with another file: that one is not this answer's to clear or close.
        if (!here()) return;
        setParsed(null);
        if (result.elsewhere > 0) setDone(result);
        else onOpenChange(false);
      } catch (e) { toast.error(api.errorText(e)); }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Import activities from CSV" description="Files exported from Vantage round-trip exactly: rows with a Vantage ID update the original entry instead of duplicating it." size="lg"
      footer={done ? <Button ref={doneButton} variant="primary" onClick={() => onOpenChange(false)}>Done</Button> : <><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" onClick={run} loading={busy} disabled={!preview || !mapped || mapped.problems.length > 0 || !parsed}>Import {preview ? preview.updates.length + (skipDupes ? preview.clean.length : preview.fresh.length) : 0} rows</Button></>}>
      {done ? (
        <div className="space-y-3 text-sm">
          <p className="flex items-start gap-2 text-ink"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" aria-hidden />Imported {done.created} new, updated {done.updated}{done.duplicates ? `, skipped ${done.duplicates} exact duplicates` : ''}.</p>
          <p className="text-ink-2">{done.elsewhere === 1 ? '1 row reads' : `${done.elsewhere} rows read`} like an award you received or training you completed. {done.elsewhere === 1 ? 'It is' : 'They are'} in your Activities for now. Awards have their own records in {placeName('/career/awards')} and training in {placeName('/career/training')}, and you can move {done.elsewhere === 1 ? 'it' : 'each one'} there from Activities.</p>
          <Link to="/record/activities" onClick={() => onOpenChange(false)} className="inline-flex text-sm font-medium text-accent hover:underline">Review {done.elsewhere === 1 ? 'it' : 'them'} in Activities</Link>
        </div>
      ) : !parsed ? (
        // The hidden input is the drop zone's only Tab stop, so the zone itself shows where the keyboard is.
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line px-4 py-10 text-center transition-colors hover:border-accent hover:bg-accent-soft/30 has-[:focus-visible]:border-accent has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) load(f); }}>
          <FileUp className="h-6 w-6 text-ink-3" />
          <span className="text-sm font-medium text-ink">Drop a .csv or .tsv here, or click to choose</span>
          <span className="text-xs text-ink-3">Any spreadsheet works; you map the columns next. Up to {MAX_IMPORT_ROWS} rows.</span>
          <input type="file" aria-label="Choose a CSV file" accept=".csv,.tsv,text/csv,text/tab-separated-values" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(f); }} />
          {error && <span className="mt-2 text-xs text-bad">{error}</span>}
        </label>
      ) : (
        <div className="space-y-4">
          {/* A file on its way in stays until it is answered: the answer clears what is chosen here and closes the dialog. */}
          <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone="accent">{parsed.name}</Badge><span className="text-ink-3">{parsed.rows.length} rows · {parsed.columns.length} columns</span><Button size="xs" variant="ghost" className="ml-auto" disabled={busy} onClick={() => setParsed(null)}>Choose another file</Button></div>
          <div>
            <p className="mb-2 text-xs font-semibold text-ink-2">Column mapping</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ACTIVITY_CSV_COLUMNS.map((c) => (
                <div key={c.key} className="flex items-center gap-2 text-sm"><span className="w-32 shrink-0 truncate text-ink-2">{c.header}{c.key === 'title' && <span className="text-bad">*</span>}</span>
                  <Select aria-label={`Column for ${c.header}`} className="h-8 text-xs" value={mapping[c.key] || '__skip'} onValueChange={(v) => setMapping((m) => ({ ...m, [c.key]: v === '__skip' ? '' : v }))} options={[{ value: '__skip', label: 'Skip' }, ...parsed.columns.map((col) => ({ value: col, label: col }))]} />
                </div>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm"><span className="mb-1 block text-xs font-semibold text-ink-2">Visibility for imported rows</span>
              <Select value={visibility} onValueChange={(v) => setVisibility(v as typeof visibility)} options={[{ value: 'keep', label: 'Use the file’s Visibility column (default private)' }, { value: 'private', label: 'Only me' }, { value: 'unit', label: 'Share with my unit', disabled: !identity?.homeUnitId }]} /></label>
            <label className="flex items-start gap-2 pt-5 text-sm text-ink-2"><input type="checkbox" checked={skipDupes} onChange={(e) => setSkipDupes(e.target.checked)} className="mt-1" />Skip exact duplicates of entries already logged</label>
          </div>
          {mapped && mapped.problems.length > 0 && (
            <div className="rounded-md border border-bad/40 bg-bad/5 p-3 text-sm"><p className="flex items-center gap-2 font-medium text-bad"><AlertTriangle className="h-4 w-4" />{mapped.problems.length} row{mapped.problems.length === 1 ? '' : 's'} cannot be imported</p>
              <ScrollRegion label="Rows left out, and why" axis="y" className="mt-1 max-h-32 overflow-y-auto"><ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-2">{mapped.problems.slice(0, 30).map((p) => <li key={p.row}>Row {p.row}: {p.issue}</li>)}</ul></ScrollRegion>
              {mapped.problems.length > 30 && <p className="mt-1 text-xs text-ink-3">…and {mapped.problems.length - 30} more</p>}</div>
          )}
          {mapped && (
            <div className="text-sm text-ink-2">
              <p aria-live="polite">{preview ? <><strong className="text-ink">{preview.updates.length}</strong> update existing entries · <strong className="text-ink">{preview.clean.length}</strong> new{preview.similar.length > 0 && <>, <strong className="text-ink">{preview.similar.length}</strong> of them similar to an entry already logged</>} · <strong className="text-ink">{preview.exact}</strong> exact duplicate{preview.exact === 1 ? '' : 's'}{preview.exact > 0 && (skipDupes ? ' (skipped)' : ' (one identical to an entry already logged is still skipped)')}{undated > 0 && <> · <strong className="text-ink">{undated}</strong> with no date</>}</>
                : screenFailed ? <span className="text-bad">These rows could not be checked against your entries. {api.errorText(screen.error)} <Button size="xs" variant="ghost" onClick={() => { if (screenRows) runScreen(screenRows); }}>Try again</Button></span>
                  : 'Checking these rows against the entries you have logged…'}</p>
              {preview && preview.similar.length > 0 && (
                <div className="mt-2 rounded-md border border-warn/40 bg-warn/[.06] px-3 py-2 text-xs text-ink-2">
                  <p id="similar-rows" className="font-medium text-ink">Similar rows that will still be added</p>
                  <ul aria-labelledby="similar-rows" className="mt-1 list-disc space-y-0.5 pl-5">{preview.similar.slice(0, 30).map((s, i) => <li key={i}><span className="fig">{formatTimeframe('activities', s.row, { pattern: 'yyyy-MM-dd', empty: 'No date' })}</span> “{s.row.title}” looks like “{s.match.title}”{s.match.date ? ' on the same day' : ''}</li>)}</ul>
                  {preview.similar.length > 30 && <p className="mt-1 text-ink-3">…and {preview.similar.length - 30} more</p>}
                  <p className="mt-1">To leave one out, delete its row in the file and choose the file again.</p>
                </div>
              )}
              <ScrollRegion label="The first rows, as they would be added" axis="y" className="mt-2 max-h-56 overflow-auto rounded-md border border-line">
                <Table label="Rows to import" head={<><th>When</th><th>Title</th><th>Qty</th><th>Value</th><th>Area</th></>} className="" minWidth={520}>
                  {mapped.records.slice(0, 25).map((r, i) => <tr key={i}><td className="fig whitespace-nowrap">{formatTimeframe('activities', r, { pattern: 'yyyy-MM-dd', empty: 'No date' })}</td><td className="max-w-xs truncate">{r.title}</td><td className="fig">{r.quantity ?? ''} {r.unit_label || ''}</td><td className="fig">{r.dollar_amount ?? ''}</td><td>{r.eval_area || ''}</td></tr>)}
                </Table>
                {mapped.records.length > 25 && <p className="px-3 py-1.5 text-2xs text-ink-3">…and {mapped.records.length - 25} more</p>}
              </ScrollRegion>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
