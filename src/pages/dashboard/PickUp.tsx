import { Link } from 'react-router-dom';
import { History } from 'lucide-react';
import { Panel } from '@/components/ui/primitives';
import { useIdentity } from '@/lib/queries';
import { recentVisits } from '@/lib/recent';

/** Where this person left off, on this device: the last few entries, cases and Marines they opened. */
export function PickUp() {
  const { data: identity } = useIdentity();
  const items = recentVisits(identity?.user.id).slice(0, 4);
  if (!items.length) return null;
  return (
    <Panel title="Pick up where you left off" padded={false}>
      <ul className="stagger divide-y divide-line">
        {items.map((r, i) => (
          <li key={r.to} style={{ '--i': i } as React.CSSProperties}>
            <Link to={r.to} className="group flex items-center gap-2.5 px-4 py-2.5 text-sm transition-colors hover:bg-surface-2">
              <History className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink">{r.title}</span>
              <span className="shrink-0 text-2xs text-ink-3">{r.kind === 'case' ? 'document' : r.kind === 'marine' ? 'Marine' : 'entry'}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
