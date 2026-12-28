import { Button, EmptyState } from '@/components/ui/primitives';
import { errorText } from '@/lib/api';

/**
 * A console page whose first read failed, or whose password confirmation was cancelled: what went wrong, and Retry. A
 * page shows it only while it has nothing to show; a refresh that fails behind a page leaves the page as it was.
 */
export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="card"><EmptyState title="Could not load" description={errorText(error)} action={<Button onClick={retry}>Retry</Button>} /></div>;
}
