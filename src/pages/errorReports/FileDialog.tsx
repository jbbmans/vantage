import { Fragment, useState } from 'react';
import { ArrowRight, Check, FileSpreadsheet } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { formatCents } from '../../../shared/money';
import { formatNumber, pluralFormatted } from '../../../shared/metrics';
import type { ErrorReportType, FiledSnapshot } from '../../../shared/errorReports';
import { day } from './shared';
import { useFileDialog } from './useFileDialog';
import { FileStep } from './FileStep';
import { SheetStep } from './SheetStep';
import { ColumnsStep } from './ColumnsStep';
import { PreviewStep } from './PreviewStep';
import { RefusedDialog } from './RefusedDialog';

export function FileDialog({ types, units, initial, onClose, onFiled }: {
  types: ErrorReportType[]; units: Array<{ id: string; label: string }>; initial: { unitId: string; typeId: string };
  onClose: () => void; onFiled: (s: FiledSnapshot) => void;
}) {
  const {
    whyId, fileInput, start, step, setStep, busy, unitId, setUnitId, typeId, setTypeId, asOf, setAsOf, note, setNote, source, inspection, layout, setSheetName,
    headerRow, setHeaderRow, keys, setKeys, roles, setRoles, closed, preview, filed, type, errorOf, changed, sheet, headers, twice, pick, toColumns, runPreview,
    toggleClosed, file, why, kept, blocked, titles,
  } = useFileDialog(types, initial);
  const [refusedOpen, setRefusedOpen] = useState(false);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} size="lg" title={titles[step]}
      description={step === 'file' ? 'The report is kept exactly as it stood on the day it was run, and never changed after. The next report of its kind is compared with it.' : type && step !== 'done' ? `${type.code} · ${type.name}, standing on ${day(asOf)}` : undefined}
      footer={
        step === 'file' ? <Fragment key="file"><Button variant="ghost" onClick={onClose}>Cancel</Button>{kept ? <Button variant="primary" disabled={Boolean(why) || busy} onClick={() => setStep('sheet')}>Next<ArrowRight className="h-4 w-4" aria-hidden /></Button> : null}</Fragment>
        : step === 'sheet' ? <Fragment key="sheet"><Button variant="ghost" onClick={() => setStep('file')}>Back</Button><Button variant="primary" disabled={!sheet || !headers.length} onClick={toColumns}>Next<ArrowRight className="h-4 w-4" aria-hidden /></Button></Fragment>
        : step === 'columns' ? <Fragment key="columns"><Button variant="ghost" onClick={() => setStep('sheet')}>Back</Button><Button variant="primary" loading={busy} disabled={!keys[0] || twice.length > 0} onClick={() => runPreview()}>Preview<ArrowRight className="h-4 w-4" aria-hidden /></Button></Fragment>
        : step === 'preview' ? <Fragment key="preview"><Button variant="ghost" onClick={() => setStep('columns')}>Back</Button><Button variant="primary" loading={busy} disabled={blocked} onClick={file}><Check className="h-4 w-4" aria-hidden />File {preview ? pluralFormatted(preview.rows, 'row') : 'it'}</Button></Fragment>
        : <Button key="done" variant="primary" onClick={() => filed && onFiled(filed)}>Open the comparison</Button>
      }
    >
      <div ref={start} role="group" aria-label={titles[step]} tabIndex={-1} className="scroll-mt-3">
        {step === 'file' && (
          <FileStep types={types} units={units} errorOf={errorOf} changed={changed} unitId={unitId} setUnitId={setUnitId} type={type} typeId={typeId} setTypeId={setTypeId}
            asOf={asOf} setAsOf={setAsOf} note={note} setNote={setNote} why={why} busy={busy} whyId={whyId} fileInput={fileInput} kept={kept} pick={pick} />
        )}

        {step === 'sheet' && inspection && (
          <SheetStep inspection={inspection} source={source} layout={layout} errorOf={errorOf} sheet={sheet} headers={headers} changed={changed} setSheetName={setSheetName} headerRow={headerRow} setHeaderRow={setHeaderRow} />
        )}

        {step === 'columns' && (
          <ColumnsStep errorOf={errorOf} keys={keys} changed={changed} setKeys={setKeys} headers={headers} roles={roles} setRoles={setRoles} sheet={sheet} headerRow={headerRow} twice={twice} />
        )}

        {step === 'preview' && preview && <PreviewStep preview={preview} asOf={asOf} busy={busy} closed={closed} toggleClosed={toggleClosed} />}

        {step === 'done' && filed && (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm text-good"><Check className="h-4 w-4" aria-hidden />Filed the {type?.code} report of {day(filed.as_of)}: {pluralFormatted(filed.row_count, 'row')}, {formatNumber(filed.open_count)} open ({formatCents(filed.open_cents)}).</p>
            {filed.rejected_rows ? (
              <>
                <p className="text-sm text-warn">{pluralFormatted(filed.rejected_rows, 'row was refused and is', 'rows were refused and are')} listed with the report.</p>
                <Button size="sm" onClick={() => setRefusedOpen(true)}>Show the refused rows</Button>
                {refusedOpen ? <RefusedDialog report={filed} onClose={() => setRefusedOpen(false)} /> : null}
              </>
            ) : null}
            <p className="text-xs text-ink-3">The file is kept exactly as uploaded, so the report can be checked against it later.</p>
          </div>
        )}

        {step !== 'file' && !inspection && <EmptyState icon={FileSpreadsheet} title="Choose a file first" />}
      </div>
    </Dialog>
  );
}
