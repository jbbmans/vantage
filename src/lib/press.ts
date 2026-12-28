import { useCallback, useEffect, useRef } from 'react';

/**
 * `afterPress(run)` runs something once the press under way is over and its click delivered, or at once when there is
 * none. A press takes the focus from a field as it starts. A page that moves, or lays something over itself, because a
 * field lost the focus does so under the pointer: the press then ends on something else, and its click goes nowhere.
 */
export function useAfterPress(): (run: () => void) => void {
  const pressing = useRef(false);
  const waiting = useRef<Array<() => void>>([]);
  useEffect(() => {
    const over = () => {
      pressing.current = false;
      const runs = waiting.current;
      waiting.current = [];
      // The browser sends the click straight after the button comes up.
      window.setTimeout(() => { for (const run of runs) run(); }, 0);
    };
    // The mouse events, which a finger's tap makes as well: its focus moves with them, after the finger has left.
    const down = () => { pressing.current = true; };
    // A drag, a context menu and a scroll bar end a press without letting go of it here.
    const moved = (e: MouseEvent) => { if (pressing.current && e.buttons === 0) over(); };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('mousemove', moved, true);
    const ends = ['mouseup', 'dragend', 'contextmenu'] as const;
    for (const end of ends) window.addEventListener(end, over, true);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('mousemove', moved, true);
      for (const end of ends) window.removeEventListener(end, over, true);
    };
  }, []);
  return useCallback((run: () => void) => {
    if (pressing.current) waiting.current.push(run);
    else run();
  }, []);
}
