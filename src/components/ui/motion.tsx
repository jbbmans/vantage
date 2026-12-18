import { useEffect, useState } from 'react';
import { useIsFetching, useIsMutating } from '@tanstack/react-query';

/**
 * A figure, shown at once. It used to count up from zero over 700 ms, which drew the tile again on every frame and kept
 * the number unreadable for most of a second on each visit.
 */
export function CountUp({ value, format = (n: number) => Math.round(n).toLocaleString() }: { value: number; format?: (n: number) => string }) {
  return <span className="fig tabular-nums">{format(value)}</span>;
}

/** A hairline across the top of the window while a page loads for the first time or a change is being saved. */
export function ActivityBar() {
  const fetching = useIsFetching({ predicate: (q) => q.state.data === undefined });
  const mutating = useIsMutating();
  const busy = fetching + mutating > 0;
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  useEffect(() => {
    if (busy) {
      const t = window.setTimeout(() => setState('busy'), 180);
      return () => window.clearTimeout(t);
    }
    setState((s) => (s === 'busy' ? 'done' : s));
    const t = window.setTimeout(() => setState('idle'), 560);
    return () => window.clearTimeout(t);
  }, [busy]);
  return <div className="activity-bar no-print" data-state={state} aria-hidden />;
}
