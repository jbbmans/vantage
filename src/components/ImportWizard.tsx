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

export { ScanNotice } from './importWizard/ScanNotice';
export { SamplePreview } from './importWizard/SamplePreview';

export default function ImportWizard({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const {
    identity, fileInput, step, setStep, busy, source, inspection, setSheetName, headerRow, setHeaderRow, keyColumn, setKeyColumn, keyColumn2, setKeyColumn2,
    mapping, setMapping, preview, job, postable, unitId, setUnitId, procedure, setProcedure, sheet, headers, takeSample, pick, toMapping, runPreview, run,
  } = useImportWizard();

  const titles: Record<Step, string> = {
    file: 'Import work from a spreadsheet',
    sheet: 'Which sheet, and where do the headings sit?',
    mapping: 'What does each column mean?',
    preview: 'Here is exactly what will happen',
    done: 'Imported',
  };

  return (
    <Dialog
      open onOpenChange={(o) => { if (!o) onClose(); }}
      title={titles[step]}
      size="lg"
      description={step === 'file' ? 'Vantage reads .xlsx workbooks and delimited text. The original file is kept unchanged and read again on every reimport.' : undefined}
      footer={
        step === 'file' ? <Button variant="ghost" onClick={onClose}>Cancel</Button>
        : step === 'sheet' ? <><Button variant="ghost" onClick={() => setStep('file')}>Back</Button><Button variant="primary" disabled={!sheet} onClick={toMapping}>Next<ArrowRight className="h-4 w-4" /></Button></>
        : step === 'mapping' ? <><Button variant="ghost" onClick={() => setStep('sheet')}>Back</Button><Button variant="primary" loading={busy} disabled={!keyColumn} onClick={runPreview}>Preview<ArrowRight className="h-4 w-4" /></Button></>
        : step === 'preview' ? <><Button variant="ghost" onClick={() => setStep('mapping')}>Back</Button><Button variant="primary" loading={busy} disabled={!preview || !(preview.will_insert.length + preview.will_update.length)} onClick={run}><Check className="h-4 w-4" />Import {formatNumber((preview?.will_insert.length || 0) + (preview?.will_update.length || 0))} rows</Button></>
        : <Button variant="primary" onClick={onImported}>Open the queue</Button>
      }
    >
      {step === 'file' && <FileStep postable={postable} unitId={unitId} setUnitId={setUnitId} fileInput={fileInput} busy={busy} pick={pick} identity={identity} takeSample={takeSample} />}

      {step === 'sheet' && inspection && <SheetStep source={source} inspection={inspection} sheet={sheet} setSheetName={setSheetName} headerRow={headerRow} setHeaderRow={setHeaderRow} />}

      {step === 'mapping' && (
        <MappingStep keyColumn={keyColumn} setKeyColumn={setKeyColumn} keyColumn2={keyColumn2} setKeyColumn2={setKeyColumn2} headers={headers} mapping={mapping}
          setMapping={setMapping} sheet={sheet} headerRow={headerRow} procedure={procedure} setProcedure={setProcedure} />
      )}

      {step === 'preview' && preview && <PreviewStep preview={preview} />}

      {step === 'done' && job && <DoneStep job={job} />}

      {step !== 'file' && !inspection && <EmptyState icon={FileSpreadsheet} title="Choose a file first" />}
    </Dialog>
  );
}
