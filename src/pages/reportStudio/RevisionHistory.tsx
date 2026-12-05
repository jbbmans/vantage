import { Download } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { DateText } from '@/components/common';
import type { EditorState } from './useEditor';

export function RevisionHistory({ history, setHistory, revisions, exportRevision }: Pick<EditorState, 'history' | 'setHistory' | 'revisions' | 'exportRevision'>) {
  return (
    <Dialog
      open={history} onOpenChange={setHistory} title="Revision history" size="md"
      description="Each revision is kept as it was saved, with the facts it was built from."
      footer={<Button variant="ghost" onClick={() => setHistory(false)}>Close</Button>}
    >
      {revisions.length === 0 ? (
        <EmptyState title="No revisions yet" description="Save one to start the history." />
      ) : (
        <ul className="space-y-2">
          {revisions.map((r) => (
            <li key={r.revision} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">Revision {r.revision}</span>
                <span className="block text-xs text-ink-3">
                  {r.first_name} {r.last_name} · <DateText value={r.created_at} />
                  {r.note ? ` · ${r.note}` : ''}
                </span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => exportRevision(r.revision)}><Download className="h-3.5 w-3.5" />Export</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
