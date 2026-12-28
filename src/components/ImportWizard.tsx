import { Fragment } from 'react';
import { ArrowRight, Check, FileSpreadsheet } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, EmptyState } from '@/components/ui/primitives';
import { formatNumber } from '../../shared/metrics';
import { type Step, useImportWizard } from './importWizard/useImportWizard';
import { FileStep } from './importWizard/FileStep';
import { SheetStep } from './importWizard/SheetStep';
import { MappingStep } from './importWizard/MappingStep';
import { PreviewStep } from './importWizard/PreviewStep';
import { DoneStep } from './importWizard/DoneStep';
import { ReadAlone } from './importWizard/ReadAlone';
import { ScanNotice } from './importWizard/ScanNotice';

export { ScanNotice } from './importWizard/ScanNotice';
export { SamplePreview } from './importWizard/SamplePreview';

export default function ImportWizard({ onClose, onImported, file }: { onClose: () => void; onImported: () => void; /** A file already in hand, dropped on the queue. */ file?: File | null }) {
  const {
    identity, fileInput, start, step, setStep, busy, source, inspection, setSheetName, headerRow, setHeaderRow, keyColumn, setKeyColumn, keyColumn2, setKeyColumn2,
    mapping, setMapping, preview, job, postable, unitId, setUnitId, procedure, setProcedure, sheet, headers, headerError, takeSample, pick, toMapping, runPreview, run, readAlone, again,
  } = useImportWizard(file);

  const changes = (preview?.will_insert.length ?? 0) + (preview?.will_update.length ?? 0);
  const unit = postable.find((m) => m.unit_id === unitId);
  const forWhom = unit ? unit.unit_short || unit.unit_name : null;
  const titles: Record<Step, string> = {
    file: 'Import work from a spreadsheet',
    sheet: 'Which sheet, and where do the headings sit?',
    mapping: 'What does each column mean?',
    preview: 'Here is exactly what will happen',
    done: 'Imported',
  };

  return (
    <Dialog
      open onOpenChange={(o) => { if (!o && !busy) { if (step === 'done') onImported(); else onClose(); } }}
      title={titles[step]}
      size="lg"
      description={step === 'file' ? 'Vantage reads .xlsx workbooks and delimited text. The original file is kept unchanged and read again on every reimport.' : undefined}
      // Preview and Import are only `loading` while they run, never disabled as well: refused, they still have focus.
      footer={
        step === 'file' ? <Button key="file" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        : step === 'sheet' ? <Fragment key="sheet"><Button variant="ghost" disabled={busy} onClick={() => setStep('file')}>Back</Button><Button variant="primary" disabled={Boolean(headerError)} onClick={toMapping}>Next<ArrowRight className="h-4 w-4" /></Button></Fragment>
        : step === 'mapping' ? <Fragment key="mapping"><Button variant="ghost" disabled={busy} onClick={() => setStep('sheet')}>Back</Button><Button variant="primary" loading={busy} disabled={!keyColumn || !headers.includes(keyColumn)} onClick={runPreview}>Preview<ArrowRight className="h-4 w-4" /></Button></Fragment>
        : step === 'preview' ? <Fragment key="preview"><Button variant="ghost" disabled={busy} onClick={() => setStep('mapping')}>Back</Button>{changes
          ? <Button variant="primary" loading={busy} onClick={run}><Check className="h-4 w-4" />Import {formatNumber(changes)} {changes === 1 ? 'row' : 'rows'}</Button>
          : <Button variant="primary" onClick={onClose}>Close</Button>}</Fragment>
        : <Button key="done" variant="primary" onClick={onImported}>Open the queue</Button>
      }
    >
      <div ref={start} role="group" aria-label={titles[step]} tabIndex={-1} className="scroll-mt-3">
        {step === 'file' && <FileStep postable={postable} unitId={unitId} setUnitId={setUnitId} fileInput={fileInput} busy={busy} pick={pick} identity={identity} takeSample={takeSample} source={source} again={again} />}

        {step === 'sheet' && inspection && <SheetStep source={source} inspection={inspection} sheet={sheet} headerError={headerError} setSheetName={setSheetName} headerRow={headerRow} setHeaderRow={setHeaderRow} />}

        {step === 'mapping' && (
          <div inert={busy}><MappingStep keyColumn={keyColumn} setKeyColumn={setKeyColumn} keyColumn2={keyColumn2} setKeyColumn2={setKeyColumn2} headers={headers} mapping={mapping}
            setMapping={setMapping} sheet={sheet} headerRow={headerRow} procedure={procedure} setProcedure={setProcedure} /></div>
        )}

        {/* A file read without asking skipped the step that says whether it was scanned, so that is said here. */}
        {step === 'preview' && preview && readAlone && <><div className="mb-3"><ScanNotice source={source} /></div><ReadAlone headers={headers} mapping={mapping} keyColumn={keyColumn} forWhom={forWhom} change={() => setStep('sheet')} changeWho={() => setStep('file')} /></>}
        {step === 'preview' && preview && <PreviewStep preview={preview} mapping={mapping} />}

        {step === 'done' && job && <DoneStep job={job} />}

        {step !== 'file' && !inspection && <EmptyState icon={FileSpreadsheet} title="Choose a file first" />}
      </div>
    </Dialog>
  );
}
