import { useEffect, useState } from 'react';
import { SERIES_HEADING } from './shared';

/**
 * Focus back on what opened a dialog once it closes (WCAG 2.4.3). These open from state, not a Radix trigger, so the
 * dialog has nowhere to return focus to by itself. When the opener is gone (the Withdraw button of a report just
 * withdrawn, or the button that filed the first report), focus goes to the series' heading, waiting a moment for it to
 * be drawn; never if the person has put focus somewhere themselves.
 */
export function useFocusBack() {
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null));
  useEffect(() => () => {
    const idle = () => !document.activeElement || document.activeElement === document.body;
    let tries = 0;
    const attempt = () => {
      if (!idle()) return;
      const to = opener && opener !== document.body && opener.isConnected ? opener : document.getElementById(SERIES_HEADING);
      if (to) to.focus();
      else if ((tries += 1) < 60) window.setTimeout(attempt, 50);
    };
    window.setTimeout(attempt, 0);
  }, [opener]);
}
