import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { invalidateImported, invalidateRecords } from '@/lib/queries';
import * as api from '@/lib/api';
import { importOutcome, outcomeText } from './importOutcome';
import { IMPORT_TABLES, type ImportPlanBody, type ImportReview, type ImportReviewRow, type ImportTable, type RowOutcome } from '../../../shared/recordTransfer';

const ATTENTION: RowOutcome[] = ['problem', 'duplicate', 'update'];

export function useRecordImportDialog(open: boolean, onOpenChange: (o: boolean) => void) {
  const toast = useToast();
  const qc = useQueryClient();
  const [review, setReview] = useState<ImportReview | null>(null);
  const [plan, setPlan] = useState<ImportPlanBody>({});
  const [busy, setBusy] = useState<'stage' | 'plan' | 'restore' | 'commit' | 'undo' | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'attention'>('all');
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [mappingOpen, setMappingOpen] = useState<string | null>(null);
  // Why a row's record could not be restored, kept on the row.
  const [unrestored, setUnrestored] = useState<Record<string, string>>({});
  const resultHeading = useRef<HTMLHeadingElement | null>(null);
  // The import on screen, counted: closing the dialog or choosing another file ends it, and what is answered after that is
  // said in a message and never shown as the review of the file read since.
  const showing = useRef(0);
  // Only the review of the latest choice is shown, and Import waits for it: an earlier answer arriving late is dropped.
  const latest = useRef(0);
  // The choices the review on screen was made with: what the page goes back to when a later choice does not get through.
  const reviewed = useRef<ImportPlanBody>({});
  const show = (r: ImportReview, chosen: ImportPlanBody) => { reviewed.current = chosen; setReview(r); setPlan(chosen); };
  // The row whose own form was applied last: it closes once the review has it, and keeps what was typed until then.
  const applied = useRef<string | null>(null);
  // The file on its way: stopped when it is left, for once read it would take the place of the one chosen since.
  const uploading = useRef<AbortController | null>(null);
  useEffect(() => () => uploading.current?.abort(), []);
  const reset = () => { uploading.current?.abort(); showing.current += 1; latest.current += 1; setBusy(null); setReview(null); setPlan({}); reviewed.current = {}; applied.current = null; setUnrestored({}); setError(''); setFilter('all'); setOpenRow(null); setMappingOpen(null); };
  useEffect(() => { if (!open) reset(); }, [open]);
  const onScreen = () => { const mine = showing.current; return () => showing.current === mine; };
  // The import button that held focus is gone once it ran: focus goes to what it did.
  const done = review && review.status !== 'staged';
  useEffect(() => { if (done) { const t = window.setTimeout(() => resultHeading.current?.focus(), 0); return () => window.clearTimeout(t); } }, [done]);

  const refresh = () => invalidateImported(qc);

  // A file read and not imported is let go: it would lapse on its own, and only one waits at a time.
  const letGo = (id: string) => { api.cancelRecordImport(id).catch(() => { /* it lapses on its own */ }); };
  const stage = async (file: File) => {
    showing.current += 1; latest.current += 1;
    const here = onScreen();
    uploading.current?.abort();
    const upload = uploading.current = new AbortController();
    setError(''); setBusy('stage');
    try { const r = await api.stageRecordImport(file, upload.signal); if (!here()) { letGo(r.id); return; } show(r, {}); setFilter(r.rows.length > 30 && r.rows.some((x) => ATTENTION.includes(x.outcome)) ? 'attention' : 'all'); }
    catch (e) { if (upload.signal.aborted) return; setError(api.errorText(e)); }
    finally { if (here()) setBusy(null); }
  };
  const replan = async (next: ImportPlanBody) => {
    if (!review) return;
    const asked = ++latest.current;
    setPlan(next); setBusy('plan');
    try {
      const r = await api.planRecordImport(review.id, next);
      if (asked !== latest.current) return;
      show(r, next);
      const row = applied.current;
      if (row) setOpenRow((o) => (o === row ? null : o));
    } catch (e) { if (asked === latest.current) { setPlan(reviewed.current); toast.error(api.errorText(e)); } }
    finally { if (asked === latest.current) { applied.current = null; setBusy(null); } }
  };
  const choose = (ref: string, choice: NonNullable<ImportPlanBody['rows']>[string]) => {
    const was = plan.rows?.[ref];
    // Each correction adds to the ones before it: fixing the field a fix revealed keeps the field fixed first.
    const fix = choice.fix ? { ...was?.fix, ...choice.fix } : was?.fix;
    return replan({ ...plan, rows: { ...plan.rows, [ref]: { ...was, ...choice, ...(fix ? { fix } : {}) } } });
  };
  const applyRow = (ref: string, choice: NonNullable<ImportPlanBody['rows']>[string]) => { applied.current = ref; return choose(ref, choice); };
  // Brings back the deleted record a row matches, then runs the review again, so the row says what is here now either way.
  const restore = async (row: ImportReviewRow) => {
    const store = api.STORES.find((s) => s === row.duplicateOf?.table);
    if (!store || !row.duplicateOf) return;
    const here = onScreen();
    setBusy('restore');
    setUnrestored(({ [row.ref]: _was, ...rest }) => rest);
    try { await api.restoreRecord(store, row.duplicateOf.id); invalidateRecords(qc, store); toast.success('Restored.'); }
    catch (e) { const why = api.errorText(e); if (here()) setUnrestored((was) => ({ ...was, [row.ref]: why })); else toast.error(why); }
    if (here()) await replan(plan);
  };
  // Shows an import whose answer was lost, or that was past this step already, as what it became; false when it is not known.
  const settle = async (e: unknown, id: string, was: ImportReview['status'], here: () => boolean) => {
    const found = await importOutcome(e, id);
    if (!found || found.status === was) return false;
    if (here()) setReview(found);
    refresh(); toast.success(outcomeText(found));
    return true;
  };
  const commit = async () => {
    if (!review) return;
    const here = onScreen();
    const asked = latest.current;
    setBusy('commit');
    try { const r = await api.commitRecordImport(review.id, { ...plan, expected: { new: review.counts.new, update: review.counts.update, stamp: review.stamp } }); if (here()) setReview(r); refresh(); toast.success('Imported.'); }
    catch (e) {
      if (await settle(e, review.id, review.status, here)) return;
      toast.error(api.errorText(e));
      // The account changed since the review, or a later review never got here: show the review as it is now.
      // A choice made while this was on its way has asked for it already, and is the one to show.
      if (e instanceof api.ApiError && e.code === 'import_changed' && asked === latest.current) {
        try { const r = await api.planRecordImport(review.id, plan); if (asked === latest.current) show(r, plan); } catch { /* the toast said it */ }
      }
    }
    // A choice whose review is still on its way keeps Import waiting for it.
    finally { if (asked === latest.current) setBusy(null); }
  };
  const undo = async () => {
    if (!review) return;
    const here = onScreen();
    setBusy('undo');
    try { const r = await api.undoRecordImport(review.id); if (here()) setReview(r); refresh(); toast.success('Import undone.'); }
    catch (e) { if (!await settle(e, review.id, review.status, here)) toast.error(api.errorText(e)); }
    finally { if (here()) setBusy(null); }
  };
  const release = () => { if (review?.status === 'staged') letGo(review.id); };
  // Both at once, without waiting for the server to let go: an answer to that has nothing left on screen to close or clear.
  const close = () => { release(); onOpenChange(false); };
  const another = () => { release(); reset(); };

  const groups = useMemo(() => {
    const rows = (review?.rows ?? []).filter((r) => filter === 'all' || ATTENTION.includes(r.outcome) || r.suggestion || r.deleted);
    const by = new Map<ImportTable, ImportReviewRow[]>();
    for (const r of rows) by.set(r.as, [...(by.get(r.as) ?? []), r]);
    return [...by.entries()].sort(([a], [b]) => IMPORT_TABLES.indexOf(a) - IMPORT_TABLES.indexOf(b));
  }, [review, filter]);
  const writes = review ? review.counts.new + review.counts.update : 0;
  const profileWrites = review?.profile?.changes.filter((c) => c.action === 'fill' || c.action === 'replace').length ?? 0;
  const fileWrites = review?.attachments.included ?? 0;
  const suggested = review?.rows.filter((r) => r.suggestion && r.as === 'activities' && (r.outcome === 'new' || r.outcome === 'update')).length ?? 0;

  return {
    review, plan, busy, error, filter, setFilter, openRow, setOpenRow, mappingOpen, setMappingOpen, resultHeading, another, stage, replan, choose, applyRow, restore, unrestored, commit, undo,
    close, groups, writes, profileWrites, fileWrites, suggested,
  };
}
