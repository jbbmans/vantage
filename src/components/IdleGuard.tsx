import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/primitives';
import * as api from '@/lib/api';

/** How long before an idle sign-out the person is asked whether they are still there. */
const WARN_MS = 2 * 60_000;
/** How often, at most, the person's own typing, clicking, scrolling or touching is reported to the server as activity. */
const REPORT_EVERY_MS = 60_000;
/** A deployment with a short limit is reported to more often than that, and never more often than this. */
const REPORT_AT_LEAST_MS = 5_000;
/** What counts as a person at work on the page. Moving the pointer does not: a nudged mouse is nobody working. */
const INPUT = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
/** How long the server gets to say when the session ends, before the page goes by the deadline it already holds. */
const ASK_MS = 5_000;

/** Asks the server when the session ends, without counting as activity. `done` resolves whatever the answer was. */
function askDeadline(): { done: Promise<void>; cancel: () => void } {
  const control = new AbortController();
  const timer = window.setTimeout(() => control.abort(), ASK_MS);
  const done = api.sessionDeadline(control.signal).then(() => undefined, () => undefined).finally(() => window.clearTimeout(timer));
  return { done, cancel: () => { window.clearTimeout(timer); control.abort(); } };
}

/**
 * About how long is left as the question opens: two minutes, or less in a tab that woke late. Asking the server first
 * takes a moment of the two minutes, so from 1:45 left it still says two. Below that it never says more than there is.
 */
function aboutLeft(ms: number): string {
  if (ms >= WARN_MS - 15_000) return 'about two minutes';
  const tens = Math.floor(ms / 10_000) * 10;
  return tens ? `about ${tens} seconds` : 'less than 10 seconds';
}

/**
 * A session ends after a short period with no activity. This keeps that period honest and its end clean:
 *
 * - The server counts a request as activity, and a person writing a long entry makes none. Their own typing, clicking,
 *   scrolling and touching is reported with one light read, at most once a minute, so the limit measures time away from
 *   the page and not time between saves. Nothing is sent without input: a page left open still ends its session.
 * - Two minutes before the end it asks whether the person is still there, and at the end it signs them out. Before
 *   either, it asks the server when the session ends: another tab may have kept it going, and a sign-out here ends the
 *   session for every tab.
 */
export default function IdleGuard({ onSignOut }: { onSignOut: (why: api.SignedOutWhy) => void }) {
  const [expiresAt, setExpiresAt] = useState<number | null>(api.sessionExpiresAt);
  const [now, setNow] = useState(() => Date.now());
  /** The deadline the server has confirmed still stands. The person is only asked about that one. */
  const [confirmed, setConfirmed] = useState<number | null>(null);
  /** What the question says is left, in the words it opened with. */
  const [opening, setOpening] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signOut = useRef(onSignOut);
  useEffect(() => { signOut.current = onSignOut; });

  useEffect(() => {
    // The time is read again with the deadline: the clock may have been put right since it was last looked at.
    const onExpiry = (e: Event) => { const at = (e as CustomEvent<number>).detail; if (Number.isFinite(at)) { setExpiresAt(at); setNow(Date.now()); } };
    window.addEventListener('vantage:session-expires', onExpiry);
    return () => window.removeEventListener('vantage:session-expires', onExpiry);
  }, []);

  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setNow(Date.now());
    const until = expiresAt - WARN_MS - Date.now();
    // Sleep until the warning is due, then count down each second while it shows.
    const t = until > 0 ? window.setTimeout(tick, until) : window.setInterval(tick, 1000);
    return () => { window.clearTimeout(t); window.clearInterval(t); };
  }, [expiresAt, now]);

  const left = expiresAt ? expiresAt - now : Infinity;
  const due = left <= WARN_MS;
  const over = left <= 0;
  const open = due && !over && confirmed === expiresAt;

  useEffect(() => {
    if (!expiresAt || !due || (confirmed === expiresAt && !over)) return;
    const asked = askDeadline();
    let live = true;
    void asked.done.then(() => {
      if (!live) return;
      const latest = api.sessionExpiresAt();
      // Signed out already because the server said the session is over, or the deadline moved: the news is in hand.
      if (latest === null || latest !== expiresAt) return;
      if (over) signOut.current('ended'); else { setOpening(aboutLeft(expiresAt - Date.now())); setConfirmed(expiresAt); }
    });
    return () => { live = false; asked.cancel(); };
  }, [expiresAt, due, over, confirmed]);

  /** When the server last heard from this page that the person is here: set as the page opens, and by each answer. */
  const reported = useRef(0);
  const every = useRef(REPORT_EVERY_MS);
  useEffect(() => {
    // A request has just moved the deadline, so what is left of it is the limit. A short limit is reported to more
    // often, so the question never comes up under someone who is typing.
    reported.current = Date.now();
    if (expiresAt) every.current = Math.min(REPORT_EVERY_MS, Math.max(REPORT_AT_LEAST_MS, (expiresAt - Date.now() - WARN_MS) / 2));
  }, [expiresAt]);
  const signedIn = expiresAt !== null;
  useEffect(() => {
    // While the question is up, its own buttons answer it.
    if (!signedIn || open) return;
    const onInput = (event: Event) => {
      if (!event.isTrusted || Date.now() - reported.current < every.current) return;
      reported.current = Date.now();
      api.stillHere().catch(() => undefined);
    };
    for (const type of INPUT) window.addEventListener(type, onInput, { capture: true, passive: true });
    return () => { for (const type of INPUT) window.removeEventListener(type, onInput, { capture: true }); };
  }, [signedIn, open]);

  const seconds = Math.max(0, Math.ceil(left / 1000));
  const stay = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { await api.me(); }
    catch (e) { setError(api.errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) stay(); }} title="Still there?" size="sm"
      // A screen reader reads the description as the question opens, and the countdown below not at all. So the time left
      // and what is lost are said first, for it alone, and the words stay as they were: changed, they could be read again.
      description={<><span className="sr-only">You will be signed out in {opening}, and unsaved text is cleared. </span>Vantage signs you out after a period with no activity, as systems holding personnel records must.</>}
      // Focus starts on staying: a key pressed as the question appears keeps the session and never ends it.
      footer={<><Button variant="ghost" onClick={() => onSignOut('chosen')}>Sign out</Button><Button autoFocus loading={busy} onClick={stay}>Stay signed in</Button></>}>
      <p className="text-sm text-ink-2">You will be signed out in <span className="fig font-semibold text-ink">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>. Saved drafts stay. Unsaved text, including unsent Quick Log text, is cleared when you sign out. Save your work before leaving.</p>
      {error && <p role="alert" className="mt-3 text-sm text-bad">{error}</p>}
    </Dialog>
  );
}
