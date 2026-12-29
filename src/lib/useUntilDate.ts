import { useRef, useState } from 'react';

/**
 * The "Until" date of a role being given. A browser reports a date typed in part, or one that is no real day, as an empty
 * field, and an empty field means the role has no end. Only the input itself knows the difference, and it says nothing
 * while it changes, so it is asked when the role is given: `untilUnread()` marks the field, moves focus to it and
 * answers true.
 */
export function useUntilDate() {
  const untilRef = useRef<HTMLInputElement | null>(null);
  const [untilError, setUntilError] = useState<string | null>(null);
  const untilUnread = () => {
    const bad = Boolean(untilRef.current?.validity.badInput);
    setUntilError(bad ? 'Finish the date or clear it.' : null);
    if (bad) untilRef.current?.focus();
    return bad;
  };
  return { untilRef, untilError, untilUnread, clearUntil: () => setUntilError(null) };
}
