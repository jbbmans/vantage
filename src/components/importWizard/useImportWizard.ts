import { useEffect, useMemo, useRef, useState } from 'react';
import { guessWorkColumns, headingProblem, workHeaders } from '../../../shared/workColumns';
import { track } from '@/lib/telemetry';
import { useToast } from '@/components/ui/toast';
import { can, useIdentity } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import * as api from '@/lib/api';
import { useStepStart } from './useStepStart';
import type { ImportJobResult, PreviewResult, SourceFileRow, SourceInspection } from '../../../shared/api/work';

export type Step = 'file' | 'sheet' | 'mapping' | 'preview' | 'done';

/**
 * How a file that needs no questions is read: one sheet, its headings on the first row, and columns Vantage knows as
 * the identifier and as what the work is. Null for any other file, which takes the sheet and column steps.
 */
function plainReading(detail: SourceInspection): { sheet: string; key: string; mapping: Record<string, string>; columns: number } | null {
  const only = detail.sheets.length === 1 ? detail.sheets[0] : null;
  const first = only?.sample?.[0];
  if (!only || !first || headingProblem(first)) return null;
  const names = workHeaders(first);
  const mapping = guessWorkColumns(names);
  const key = names.find((h) => mapping[h] === 'reference');
  return key && names.some((h) => mapping[h] === 'title') ? { sheet: only.name, key, mapping, columns: only.columns } : null;
}
const damagedIdentifiers = (result: PreviewResult) => (result.rejections || []).filter((r) => /digits|scientific|rounded/i.test(String(r.reason || ''))).length;

/** `initialFile` is a file already in hand (dropped on the queue): the wizard opens reading it. */
export function useImportWizard(initialFile?: File | null) {
  const toast = useToast();
  const { data: identity } = useIdentity();
  const fileInput = useRef<HTMLInputElement>(null);
  const inHand = useRef<File | null>(null);
  const [step, setStep] = useState<Step>('file');
  const { start, staysRef } = useStepStart(step);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<SourceFileRow | null>(null);
  const [inspection, setInspection] = useState<SourceInspection | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState(1);
  const [keyColumn, setKeyColumn] = useState('');
  // A second column, for a sheet whose first identifier repeats across lines (a document number and its line).
  const [keyColumn2, setKeyColumn2] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [job, setJob] = useState<ImportJobResult | null>(null);
  // Set when the file needed no questions and the wizard went straight to the preview, which then says how it was read.
  const [readAlone, setReadAlone] = useState(false);
  // Shared work goes only where the person may post it; anyone else starts on Just me rather than on a refusal at preview.
  const postable = (identity?.memberships || []).filter((m) => can(identity, PERMISSIONS.CREATE_SHARED_WORK, m.unit_id));
  const [unitId, setUnitId] = useState(postable.some((m) => m.unit_id === identity?.homeUnitId) ? identity!.homeUnitId! : '');
  const [procedure, setProcedure] = useState('none');
  // What Import last sent, and the identifier it went under. The server answers an identifier it has finished with the
  // import it made then, so a plan sent again unchanged keeps its own and a changed plan takes a new one.
  const sent = useRef({ plan: '', key: '' });
  const openedAt = useRef(0);
  const stepRef = useRef<Step>('file');
  const finished = useRef(false);
  useEffect(() => { openedAt.current = Date.now(); }, []);
  useEffect(() => { stepRef.current = step; }, [step]);
  useEffect(() => () => {
    if (finished.current || stepRef.current === 'done') return;
    const where = stepRef.current === 'file' ? 'at_upload' : stepRef.current === 'sheet' || stepRef.current === 'mapping' ? 'at_mapping' : 'at_preview';
    track('import.abandoned', { state: where }, { form_ms: Date.now() - openedAt.current });
  }, []);

  const sheet = useMemo(() => (inspection?.sheets || []).find((s) => s.name === sheetName) || inspection?.sheets?.[0], [inspection, sheetName]);
  const heading = sheet?.sample?.[headerRow - 1];
  const headerError = !sheet ? 'Choose a sheet.' : !Number.isInteger(headerRow) || headerRow < 1 || !heading
    ? 'Choose a row from the sample below.' : headingProblem(heading);
  const headers = useMemo(() => workHeaders(heading ?? []), [heading]);
  const lastMapping = useRef('');

  // The demo's own synthetic sheet, so a leader can watch a tasker arrive without a real file to hand.
  const takeSample = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/demo/sample.csv', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('The sample sheet could not be fetched.');
      await pick(new File([await res.blob()], 'FY26-Q4-UMT-batch-2 (synthetic).csv', { type: 'text/csv' }));
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };
  const pick = async (file: File, opening = false) => {
    staysRef.current = opening;
    setBusy(true);
    try {
      const uploaded = await api.uploadSource(file, { unitId: unitId || null, visibility: unitId ? 'unit' : 'private' });
      setSource(uploaded); inHand.current = file;
      const detail = await api.inspectSource(uploaded.id);
      setInspection(detail);
      setHeaderRow(1);
      setSheetName(detail.sheets[0]?.name || '');
      setReadAlone(false);
      // A file that needs no questions goes straight to what the import would do. A preview the server refuses takes
      // the sheet and column steps instead, where the reason shows.
      const plain = plainReading(detail);
      const result = plain && await api.previewImport({
        source_file_id: uploaded.id, sheet_name: plain.sheet, header_row: 1, key_columns: [plain.key], mapping: plain.mapping,
        unit_id: unitId || null, visibility: unitId ? 'unit' : 'private', procedure: null,
      }).catch(() => null);
      if (plain && result) {
        setMapping(plain.mapping); setKeyColumn(plain.key); setKeyColumn2(''); setProcedure('none');
        lastMapping.current = JSON.stringify([uploaded.id, plain.sheet, 1]);
        setPreview(result); setReadAlone(true); setStep('preview');
        const mapped = Object.keys(plain.mapping).length;
        track('import.previewed', { rows: result.total_rows || 0, mapped_columns: mapped, unmapped_columns: Math.max(0, plain.columns - mapped), damaged_identifiers: damagedIdentifiers(result) });
      } else setStep('sheet');
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };
  // A file dropped on the queue is read as the wizard opens, once, and the step it reaches does not move focus.
  const dropped = useRef(initialFile ?? null);
  useEffect(() => { const file = dropped.current; dropped.current = null; if (file) void pick(file, true); });
  // An upload belongs to whoever it was read for, so changing that reads the same file again rather than asking for it twice.
  const again = () => { if (inHand.current) void pick(inHand.current); };

  const toMapping = () => {
    if (headerError || !sheet || !source) return;
    const selection = JSON.stringify([source.id, sheet.name, headerRow]);
    if (selection !== lastMapping.current) {
      const guessed = guessWorkColumns(headers);
      setMapping(guessed);
      setKeyColumn(headers.find((h) => guessed[h] === 'reference') || headers[0] || '');
      setKeyColumn2('');
      setProcedure('none');
      lastMapping.current = selection;
    }
    setPreview(null);
    setStep('mapping');
  };

  const plan = () => ({
    source_file_id: source?.id ?? '',
    sheet_name: sheet?.name || '',
    header_row: headerRow,
    key_columns: [keyColumn, keyColumn2].filter((k, i, all) => k && all.indexOf(k) === i),
    mapping,
    unit_id: unitId || null,
    visibility: unitId ? 'unit' : 'private',
    procedure: procedure === 'none' ? null : procedure,
  });

  const runPreview = async () => {
    setBusy(true);
    try {
      const result = await api.previewImport(plan());
      setPreview(result);
      setReadAlone(false);
      setStep('preview');
      track('import.previewed', {
        rows: result.total_rows || 0,
        mapped_columns: Object.keys(mapping).length,
        unmapped_columns: Math.max(0, (inspection?.sheets?.find((x) => x.name === sheetName)?.columns || 0) - Object.keys(mapping).length),
        damaged_identifiers: damagedIdentifiers(result),
      });
    }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };

  const run = async () => {
    setBusy(true);
    try {
      const going = plan();
      const asText = JSON.stringify(going);
      if (sent.current.plan !== asText) sent.current = { plan: asText, key: `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
      const result = await api.runImport(going, sent.current.key);
      // Only a finished import reaches the last step, which says what came in. Any other stays here, to be run again.
      if (result.status !== 'completed') throw new Error('This import did not finish, so nothing was imported. Select Import to run it again.');
      finished.current = true;
      setJob(result);
      setStep('done');
    } catch (e) {
      track('import.abandoned', { state: 'save_failed' }, { form_ms: Date.now() - openedAt.current });
      toast.error(api.errorText(e));
    }
    finally { setBusy(false); }
  };

  return {
    identity, fileInput, start, step, setStep, busy, source, inspection, setSheetName, headerRow, setHeaderRow, keyColumn, setKeyColumn, keyColumn2, setKeyColumn2,
    mapping, setMapping, preview, job, postable, unitId, setUnitId, procedure, setProcedure, sheet, headers, headerError, takeSample, pick, toMapping, runPreview, run, readAlone, again,
  };
}
