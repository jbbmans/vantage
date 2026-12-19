import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

export function IntegrityBadge({ integrity }: { integrity: { status: string; count: number; reason?: string } | undefined }) {
  if (!integrity || !integrity.count) return null;
  const ok = integrity.status === 'verified';
  return (
    <div className={cn('flex items-center gap-1.5 text-xs', ok ? 'text-ink-3' : integrity.status === 'broken' ? 'text-bad' : 'text-warn')} title={integrity.reason || 'Every entry is sealed into this document’s chain; a changed, removed or inserted entry would show here.'}>
      {ok ? <ShieldCheck className="h-3.5 w-3.5 text-good" aria-hidden /> : <ShieldAlert className="h-3.5 w-3.5" aria-hidden />}
      <span>{ok ? `History sealed · ${integrity.count} entries` : integrity.status === 'broken' ? 'History seal broken' : 'History not sealed'}</span>
    </div>
  );
}
