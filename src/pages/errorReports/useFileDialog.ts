import { useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import type { SourceFileRow, SourceInspection } from '../../../shared/api/work';
import { useIdentity } from '@/lib/queries';
import { todayIso } from '@/lib/utils';
import * as api from '@/lib/api';
import {
  SINGLE_ROLES, guessRole, normalStatus,
  type ColumnRole, type ErrorReportLayout, type ErrorReportPreview, type ErrorReportType, type FiledSnapshot,
} from '../../../shared/errorReports';
import { useStepStart } from '@/components/importWizard/useStepStart';
import { errorKeys } from './shared';
import { useFocusBack } from './useFocusBack';
import { FIELDS, HEADING_ROWS, STEPS, guessKey, listed, type Step } from './filing';

export function useFileDialog(types: ErrorReportType[], initial: { unitId: string; typeId: string }) {
  useFocusBack();
  const toast = useToast();
  const whyId = useId();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const fileInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>('file');
  const { start } = useStepStart(step);
  const [busy, setBusy] = useState(false);
  const [unitId, setUnitId] = useState(initial.unitId);
  const [typeId, setTypeId] = useState(types.some((t) => t.id === initial.typeId) ? initial.typeId : types[0]?.id ?? '');
  const [asOf, setAsOf] = useState(todayIso());
  const [note, setNote] = useState('');
  const [source, setSource] = useState<SourceFileRow | null>(null);
  const [inspection, setInspection] = useState<SourceInspection | null>(null);
  const [layout, setLayout] = useState<ErrorReportLayout | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState(1);
  const [keys, setKeys] = useState<[string, string]>(['', '']);
  const [roles, setRoles] = useState<Record<string, ColumnRole>>({});
  // Null until the first preview, which ticks the statuses that usually mean closed when no earlier report says.
  const [closed, setClosed] = useState<string[] | null>(null);
  const [preview, setPreview] = useState<ErrorReportPreview | null>(null);
  const [filed, setFiled] = useState<FiledSnapshot | null>(null);
  // The file read, and the unit and report it was read for: a step sent back to the first goes on with it.
  const [picked, setPicked] = useState<{ name: string; for: string } | null>(null);
  // What the server refused, by field, shown at the field until it is changed.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const type = types.find((t) => t.id === typeId);
  const errorOf = (field: string) => fieldErrors[field] ?? null;
  const changed = (field: string) => setFieldErrors((all) => {
    if (!(field in all)) return all;
    const rest = { ...all };
    delete rest[field];
    return rest;
  });
  /**
   * A refusal. One that names fields goes back to the step that asks for the first of them, and says so at each field,
   * which is marked invalid and described by it (WCAG 3.3.1, 3.3.3); the toast says it in full.
   */
  const refused = (e: unknown) => {
    const named: Record<string, string> = {};
    if (e instanceof api.ApiError && e.fieldErrors) for (const [k, v] of Object.entries(e.fieldErrors)) named[k.split('.')[0]] ??= v;
    setFieldErrors(named);
    const to = STEPS.find((s) => Object.keys(named).some((k) => FIELDS[k]?.step === s));
    if (to && STEPS.indexOf(to) < STEPS.indexOf(step)) setStep(to);
    const validation = e instanceof api.ApiError && e.code === 'validation' && Object.keys(named).length > 0;
    toast.error(validation ? Object.entries(named).map(([k, v]) => `${FIELDS[k]?.label ?? k}: ${v}`).join(' ') : e instanceof Error ? e.message : api.errorText(e));
  };

  const sheet = useMemo(() => (inspection?.sheets || []).find((s) => s.name === sheetName) || inspection?.sheets?.[0], [inspection, sheetName]);
  const headers = useMemo(() => (sheet?.sample?.[headerRow - 1] || []).map((h, i) => (h || '').trim() || `Column ${i + 1}`), [sheet, headerRow]);
  const twice = SINGLE_ROLES.filter((role) => headers.filter((h) => roles[h] === role).length > 1);

  const pick = async (file: File) => {
    setBusy(true);
    try {
      // Shared with the unit when the filer belongs to it. Filed for a unit beneath theirs, it stays the filer's own
      // upload, since the intake shares a file only with a unit its uploader belongs to; the report keeps every row either way.
      const member = Boolean(identity?.memberships.some((m) => m.unit_id === unitId));
      const uploaded = await api.uploadSource(file, member ? { unitId, visibility: 'unit' } : { unitId: null, visibility: 'private' });
      const [detail, last] = await Promise.all([api.inspectSource(uploaded.id), api.errorReportLayout(unitId, typeId)]);
      setSource(uploaded); setInspection(detail); setLayout(last.layout);
      setSheetName(last.layout && detail.sheets.some((s) => s.name === last.layout!.sheet_name) ? last.layout.sheet_name : detail.sheets[0]?.name || '');
      setHeaderRow(Math.min(last.layout?.header_row ?? 1, HEADING_ROWS));
      setPicked({ name: file.name, for: `${unitId}|${typeId}` });
      setStep('sheet');
    } catch (e) { refused(e); }
    finally { setBusy(false); }
  };

  // The file, sheet and heading row the column choices were made for. While they stand, going back and on again keeps
  // every choice. Choosing another unit or report means reading a file again, which is another source.
  const chosenFor = useRef('');
  const toColumns = () => {
    const selection = JSON.stringify([source?.id, sheet?.name, headerRow]);
    if (selection !== chosenFor.current) {
      const from = layout?.columns ?? {};
      setRoles(Object.fromEntries(headers.map((h) => [h, from[h] ?? guessRole(h)])));
      const kept = (layout?.key_columns ?? []).filter((k) => headers.includes(k));
      setKeys(kept.length ? [kept[0], kept[1] ?? ''] : [guessKey(headers), '']);
      setClosed(layout ? layout.closed_statuses : null);
      chosenFor.current = selection;
    }
    setStep('columns');
  };

  const plan = (closedStatuses: string[] | null): api.ErrorFilingPlan => ({
    unit_id: unitId, type_id: typeId, as_of: asOf, source_file_id: source?.id ?? '', sheet_name: sheet?.name || '', header_row: headerRow,
    key_columns: keys.filter((k, i, all) => k && all.indexOf(k) === i), columns: roles, closed_statuses: closedStatuses, note: note.trim() || null,
  });

  // Each preview is numbered, so an answer to an earlier tick that comes late never replaces the answer to a later one.
  const asked = useRef(0);
  /**
   * Preview the filing. With no statuses chosen yet (a series' first report), the server ticks those that usually mean
   * closed and says which: one request. `undo` is what to put back if this preview is refused.
   */
  const runPreview = async (next = closed, undo?: string[] | null) => {
    const n = (asked.current += 1);
    setBusy(true);
    try {
      const result = await api.previewErrorReport(plan(next));
      if (n !== asked.current) return;
      setFieldErrors({}); setClosed(result.closed_statuses); setPreview(result); setStep('preview');
    } catch (e) {
      if (n !== asked.current) return;
      if (undo !== undefined) setClosed(undo);
      refused(e);
    } finally { if (n === asked.current) setBusy(false); }
  };
  // The box is ticked at once and stays where it is, focus with it (WCAG 2.4.3); the counts follow when the preview answers.
  const toggleClosed = (status: string, on: boolean) => {
    const k = normalStatus(status);
    const was = closed ?? [];
    const next = on ? [...new Set([...was, k])] : was.filter((x) => x !== k);
    setClosed(next);
    void runPreview(next, was);
  };

  const file = async () => {
    setBusy(true);
    try {
      const result = await api.fileErrorReport(plan(closed ?? []));
      setFiled(result); setStep('done');
      await qc.invalidateQueries({ queryKey: errorKeys.all });
    } catch (e) { refused(e); }
    finally { setBusy(false); }
  };
  // The file is chosen once the unit, the report and its day are; the drop zone says which is missing, not just greys out.
  const missing = [!unitId && 'the unit', !typeId && 'the report', !asOf && 'the day it stands on'].filter((x): x is string => Boolean(x));
  const why = !types.length ? 'No kind of error report is active in this Unit Instance. A Unit Manager can add or restore one in the console.'
    : missing.length ? `Choose ${listed(missing)} first.` : null;
  const kept = inspection && picked?.for === `${unitId}|${typeId}` ? picked : null;

  const blocked = Boolean(preview?.same_file || preview?.same_day || !preview?.rows);
  const titles: Record<Step, string> = {
    file: 'File an error report', sheet: 'Which sheet, and where do the headings sit?', columns: 'What does each column hold?',
    preview: 'Here is what will be filed', done: 'Filed',
  };

  return {
    whyId, fileInput, start, step, setStep, busy, unitId, setUnitId, typeId, setTypeId, asOf, setAsOf, note, setNote, source, inspection, layout, setSheetName,
    headerRow, setHeaderRow, keys, setKeys, roles, setRoles, closed, preview, filed, type, errorOf, changed, sheet, headers, twice, pick, toColumns, runPreview,
    toggleClosed, file, why, kept, blocked, titles,
  };
}

export type FileFlow = ReturnType<typeof useFileDialog>;
