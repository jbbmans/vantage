import { useLayoutEffect, useRef } from 'react';

/**
 * Where each step of a wizard starts. The steps change inside one open dialog, so without this the next one opens as far
 * down as the last was read, and nothing says it opened. Put `start` on an element with tabIndex -1 that holds the step
 * and is named by its title: when `step` changes it is brought to the top and takes focus, so its title is read and the
 * next press is not of a button that took the last one's place. Give each step's buttons a key of their own as well, or
 * React turns one step's button into the next one's. The dialog places focus itself when it opens. Set `staysRef.current` for
 * a step nobody pressed anything to reach: focus is left alone for it.
 */
export function useStepStart(step: string) {
  const start = useRef<HTMLDivElement>(null);
  const staysRef = useRef(false);
  const shown = useRef(step);
  // Before the browser paints, and before the dialog notices the last button has gone and takes focus itself.
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    if (staysRef.current) { staysRef.current = false; return; }
    start.current?.focus({ preventScroll: true });
    start.current?.scrollIntoView({ block: 'start' });
  }, [step]);
  return { start, staysRef };
}
