import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { SourceFileRow } from '../../../shared/api/work';

export function ScanNotice({ source }: { source: SourceFileRow | null }) {
  if (!source) return null;
  if (source.scan_status === 'clean') {
    return <p className="flex items-center gap-2 rounded-md border border-good/40 bg-good/5 px-3 py-2 text-xs text-ink"><ShieldCheck className="h-4 w-4 text-good" />Scanned clean by {source.scanner}.</p>;
  }
  if (source.scan_status === 'skipped') {
    return <p className="flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2"><ShieldAlert className="h-4 w-4 text-ink-3" />{source.scan_detail}</p>;
  }
  return <p className="flex items-center gap-2 rounded-md border border-bad/40 bg-bad/5 px-3 py-2 text-xs text-ink"><ShieldAlert className="h-4 w-4 text-bad" />{source.scan_detail}</p>;
}
