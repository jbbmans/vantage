import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { errorText } from '@/lib/api';

/**
 * Reads a page of checks again. One that cannot be read says so in a message: the page stays as it was, with the time it
 * was last checked and whatever is being typed on it.
 */
export function CheckAgain({ query }: { query: { refetch: () => Promise<{ isError: boolean; error: unknown }>; isFetching: boolean } }) {
  const toast = useToast();
  const again = async () => { const read = await query.refetch(); if (read.isError) toast.error(errorText(read.error)); };
  return <Button size="sm" variant="ghost" onClick={again} loading={query.isFetching}><RefreshCw className="h-3.5 w-3.5" />Check again</Button>;
}
