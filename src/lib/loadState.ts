const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;

/** The read was refused, or what it asked for is gone: the person may not have it any more, whatever was read before. */
export const isWithdrawn = (error: unknown) => { const status = statusOf(error); return status === 403 || status === 404; };

/** What was held when a read of it was answered 403 or 404, until a read of it is answered again. */
const withdrawn = new WeakSet<object>();

/**
 * Whether a page has nothing to show for a read, so it shows the failure in place of itself. A page already open is read
 * again on its own: when the person comes back to it, and after each change. One of those failing, on a weak connection
 * or while the server restarts, leaves the page as it was with what was typed on it. One answered 403 or 404 closes it,
 * and a failed read after that does not bring it back.
 */
export function readFailed({ data, error }: { data: unknown; error: unknown }): boolean {
  const held = typeof data === 'object' && data !== null ? data : null;
  if (!error) { if (held) withdrawn.delete(held); return false; }
  if (!held) return data === undefined || data === null || isWithdrawn(error);
  if (isWithdrawn(error)) withdrawn.add(held);
  return withdrawn.has(held);
}
