import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/Menu';
import type { HandoffCandidate } from '../../../shared/bulkWork';

/**
 * Putting work in somebody's hands from the queue itself: open the menu on a row (or on the selection), choose a name,
 * done. Who may take the work is the server's answer, asked only when the menu opens, so a list of two hundred rows
 * makes no request until somebody reaches for one. The same people the case page's Assign and "Update selected" offer.
 */
export function AssignMenu({ ids, heading, onAssign, onRelease, disabled, busy = false, children }: {
  /** The cases to assign: one row, or the selection. */
  ids: string[];
  heading: string;
  onAssign: (person: HandoffCandidate) => void;
  /** Offered when the work is held and the reader may put it back. */
  onRelease?: () => void;
  disabled?: boolean;
  /** A move is running on the row: the control keeps focus, and the menu stays shut. */
  busy?: boolean;
  /** The control that opens the menu. */
  children: ReactNode;
}) {
  const [wanted, setWanted] = useState(false);
  const [open, setOpen] = useState(false);
  const people = useQuery({ queryKey: ['bulk-candidates', ids], queryFn: () => api.bulkHandoffCandidates(ids), enabled: wanted && ids.length > 0, staleTime: 60_000, retry: false });
  return (
    <Menu open={open} onOpenChange={(to) => {
      if (to && busy) return;
      // Names that could not be read are asked for again, rather than the same refusal shown until something else asks.
      if (to) { setWanted(true); if (people.isError) void people.refetch(); }
      setOpen(to);
    }}>
      <MenuTrigger asChild disabled={disabled}>{children}</MenuTrigger>
      <MenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
        <p className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-ink-3">{heading}</p>
        {people.isPending ? <p className="px-2.5 py-2 text-sm text-ink-3">Loading who can take it…</p>
          : readFailed(people) || !people.data ? <p role="alert" className="px-2.5 py-2 text-sm text-bad">{api.errorText(people.error)}</p>
          : people.data.length === 0 ? <p className="px-2.5 py-2 text-sm text-ink-3">Nobody else can pick this up.</p>
          : people.data.map((person) => <MenuItem key={person.id} onSelect={() => onAssign(person)}>{[person.rank, person.name].filter(Boolean).join(' ')}</MenuItem>)}
        {onRelease && (<><MenuSeparator /><MenuItem icon={Undo2} onSelect={onRelease}>Back to the queue</MenuItem></>)}
      </MenuContent>
    </Menu>
  );
}
