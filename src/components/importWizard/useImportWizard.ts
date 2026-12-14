import { useEffect, useMemo, useRef, useState } from 'react';
import { track } from '@/lib/telemetry';
import { useToast } from '@/components/ui/toast';
import { can, useIdentity } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import * as api from '@/lib/api';
import type { ImportJobResult, PreviewResult, SourceFileRow, SourceInspection } from '../../../shared/api/work';

export type Step = 'file' | 'sheet' | 'mapping' | 'preview' | 'done';

export function useImportWizard() {
  const toast = useToast();
  const { data: identity } = useIdentity();
  const fileInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>('file');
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
  // Shared work goes only where the person may post it; anyone else starts on Just me rather than on a refusal at preview.
  const postable = (identity?.memberships || []).filter((m) => can(identity, PERMISSIONS.CREATE_SHARED_WORK, m.unit_id));
  const [unitId, setUnitId] = useState(postable.some((m) => m.unit_id === identity?.homeUnitId) ? identity!.homeUnitId! : '');
  const [procedure, setProcedure] = useState('none');
  const [runKey, setRunKey] = useState('');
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
  const headers: string[] = useMemo(() => {
    const row = sheet?.sample?.[headerRow - 1] || [];
    return row.map((h: string, i: number) => (h || '').trim() || `Column ${i + 1}`);
  }, [sheet, headerRow]);

  // The demo's own synthetic sheet, so a leader can watch a tasker arrive without a real file to hand.
  const takeSample = async () => {
    try {
      const res = await fetch('/api/demo/sample.csv', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('The sample sheet could not be fetched.');
      await pick(new File([await res.blob()], 'FY26-Q4-UMT-batch-2 (synthetic).csv', { type: 'text/csv' }));
    } catch (e) { toast.error(api.errorText(e)); }
  };
  const pick = async (file: File) => {
    setBusy(true);
    try {
      const uploaded = await api.uploadSource(file, { unitId: unitId || null, visibility: unitId ? 'unit' : 'private' });
      setSource(uploaded);
      const detail = await api.inspectSource(uploaded.id);
      setInspection(detail);
      setSheetName(detail.sheets[0]?.name || '');
      setStep('sheet');
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };

  const toMapping = () => {
    const guessed: Record<string, string> = {};
    for (const h of headers) {
      const l = h.toLowerCase();
      if (/commit/.test(l)) guessed[h] = 'commitment';
      else if (/oblig/.test(l)) guessed[h] = 'obligation';
      else if (/expens|deliver|receipt|accrual/.test(l)) guessed[h] = 'delivered';
      else if (/disburs|paid|payment/.test(l)) guessed[h] = 'paid';
      else if (/method|purchase type|vehicle/.test(l)) guessed[h] = 'purchase_method';
      else if (/error|reject|message|reason/.test(l)) guessed[h] = 'error_text';
      else if (/^(document|doc|id|number|no\.?|key|reference|ref)\b/.test(l)) guessed[h] = 'reference';
      else if (/desc|title|subject|summary|what/.test(l)) guessed[h] = 'title';
      else if (/due|deadline|suspense/.test(l)) guessed[h] = 'due_date';
      else if (/amount|value|dollar|cost|balance/.test(l)) guessed[h] = 'amount';
      else if (/type|category|fund/.test(l)) guessed[h] = 'amount_type';
      else if (/status|state/.test(l)) guessed[h] = 'state';
      else if (/count|qty|quantity/.test(l)) guessed[h] = 'quantity';
      else guessed[h] = 'keep';
    }
    setMapping(guessed);
    setKeyColumn(headers.find((h) => guessed[h] === 'reference') || headers[0] || '');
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
      setRunKey(crypto.randomUUID());
      setPreview(result);
      setStep('preview');
      track('import.previewed', {
        rows: result.total_rows || 0,
        mapped_columns: Object.keys(mapping).length,
        unmapped_columns: Math.max(0, (inspection?.sheets?.find((x) => x.name === sheetName)?.columns || 0) - Object.keys(mapping).length),
        damaged_identifiers: (result.rejections || []).filter((r) => /digits|scientific|rounded/i.test(String(r.reason || ''))).length,
      });
    }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };

  const run = async () => {
    setBusy(true);
    try {
      if (!preview?.preview_token) { setStep('mapping'); return; }
      const result = await api.runImport({ ...plan(), preview_token: preview.preview_token }, runKey);
      finished.current = true;
      setJob(result);
      setStep('done');
    } catch (e) {
      if ((e as { status?: number }).status === 409) { setPreview(null); setStep('mapping'); }
      track('import.abandoned', { state: 'save_failed' }, { form_ms: Date.now() - openedAt.current });
      toast.error(api.errorText(e));
    }
    finally { setBusy(false); }
  };

  return {
    identity, fileInput, step, setStep, busy, source, inspection, setSheetName, headerRow, setHeaderRow, keyColumn, setKeyColumn, keyColumn2, setKeyColumn2,
    mapping, setMapping, preview, job, postable, unitId, setUnitId, procedure, setProcedure, sheet, headers, takeSample, pick, toMapping, runPreview, run,
  };
}
