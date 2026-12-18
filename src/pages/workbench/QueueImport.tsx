import { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import ImportWizard from '@/components/ImportWizard';

const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
/** Another dialog is open: a file dropped over it is that dialog's business, or nobody's. */
const dialogOpen = () => Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));

/**
 * Importing into the queue: the dialog the Import work button opens, and a report dropped anywhere on the page, which
 * opens the same dialog with the file already being read. Dropping is the quick way in for a mouse; the button is there
 * for everyone, and a keyboard never needs the drop.
 */
export function QueueImport({ importing, setImporting, refresh }: { importing: boolean; setImporting: (open: boolean) => void; refresh: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (importing) return undefined;
    let depth = 0;
    const enter = (e: DragEvent) => { if (!carriesFiles(e) || dialogOpen()) return; depth += 1; setOver(true); };
    const leave = (e: DragEvent) => { if (!carriesFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(false); };
    // Without this the browser opens the file in place of the page.
    const hold = (e: DragEvent) => { if (carriesFiles(e) && !dialogOpen()) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e) || dialogOpen()) return;
      e.preventDefault();
      depth = 0; setOver(false);
      const dropped = e.dataTransfer?.files?.[0];
      if (dropped) { setFile(dropped); setImporting(true); }
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', hold); window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', hold); window.removeEventListener('drop', drop);
      setOver(false);
    };
  }, [importing, setImporting]);
  const close = () => { setFile(null); setImporting(false); };
  return (
    <>
      {over && !importing && (
        <div className="no-print pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-deep/40" aria-hidden>
          <p className="flex items-center gap-2 rounded-xl bg-surface px-5 py-4 text-md font-semibold text-ink shadow-modal"><Upload className="h-5 w-5 text-accent" />Drop the report to import it</p>
        </div>
      )}
      {importing && <ImportWizard file={file} onClose={close} onImported={() => { close(); refresh(); }} />}
    </>
  );
}
