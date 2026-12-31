import { Button, EmptyState } from '@/components/ui/primitives';
import { errorText } from '@/lib/api';
import { isWithdrawn } from '@/lib/loadState';
import { cn } from '@/lib/utils';

/**
 * A console page whose first read failed, or whose password confirmation was cancelled: what went wrong, and Retry. A
 * page shows it only while it has nothing to show; a refresh that fails behind a page leaves the page as it was.
 */
export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="card"><EmptyState title="Could not load" description={errorText(error)} action={<Button onClick={retry}>Retry</Button>} /></div>;
}

/**
 * The same for one part of a page, or in a dialog: asked for again where it stands, with nothing else open or typed lost.
 * One that is gone, or not this person's to read, is not offered again.
 */
export function PartFailed({ error, retry, what, so, className }: {
  error: unknown; retry: () => void; what?: string;
  /** What is left out for as long as it is missing, after "could not load, so". */
  so?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <p role="alert" className="min-w-0 flex-1 text-sm text-bad">{what ? `${what} could not load${so ? `, so ${so}` : ''}. ` : ''}{errorText(error)}</p>
      {!isWithdrawn(error) && <Button size="sm" onClick={retry}>Try again</Button>}
    </div>
  );
}
