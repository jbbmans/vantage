import { useEffect, useLayoutEffect, useState } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { formatDate, isoDay } from '../../shared/metrics';
import { calendarNow } from './calendar';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export const initials = (first?: string | null, last?: string | null) => `${(first || '').charAt(0)}${(last || '').charAt(0)}`.toUpperCase() || 'V';
export const fullName = (p?: { first_name?: string | null; last_name?: string | null; rank_abbr?: string | null; rank?: { abbr?: string } | null } | null) =>
  p ? `${p.rank_abbr || p.rank?.abbr || ''} ${p.first_name || ''} ${p.last_name || ''}`.replace(/\s+/g, ' ').trim() : '';
/** Rank and last name, as a list or a sentence names someone. */
export const shortName = (p: { rank_abbr?: string | null; last_name: string }) => `${p.rank_abbr || ''} ${p.last_name}`.trim();
export const humanize = (s?: string | null) => String(s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** An award's type in words, the same wherever a type is shown: "loa" is a stored code, never a word. */
export const awardTypeName = (type?: string | null) => (type === 'loa' ? 'Letter of appreciation' : humanize(type));
export const timeAgo = (iso?: string | null) => {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return formatDate(iso);
};
/** One way to write a date range everywhere: "4 Jul 26 – 1 Oct 26". */
export const formatRange = (from?: string | null, to?: string | null) => `${formatDate(from)} – ${formatDate(to)}`;
/** A moment in a record's history, written out in full: "28 Sep 26 1432". Relative times alone do not hold up in a review. */
export const formatStamp = (iso?: string | null) => (iso ? formatDate(iso, 'dd MMM yy HHmm') : '');
export { isoDay };
/** Today on the person's calendar (calendar.ts): the zone they chose, or this device's. */
export const todayIso = () => isoDay(calendarNow());

/** How a scripted scroll moves: at once for a person who asked for reduced motion, since the style sheet cannot tell it to. */
export const scrollMotion = (): ScrollBehavior => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/**
 * Moves focus on from a card that is about to go, with the button pressed inside it: to the next heading on the page,
 * or to the page when none follows. Call it before the card goes, while it still has a place among the others.
 */
export function focusPast(card: Element | null) {
  const main = document.getElementById('main');
  const follows = (h: HTMLElement) => Boolean(card && !card.contains(h) && card.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING && h.getClientRects().length);
  const next = [...(main?.querySelectorAll<HTMLElement>('h2') ?? [])].find(follows);
  next?.setAttribute('tabindex', '-1');
  (next ?? main)?.focus({ preventScroll: true });
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia?.(query).matches ?? false));
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/**
 * Does this element's content overflow it (sideways, down with `axis="y"`, or either way with `axis="both"`)? Kept
 * current as the element, or what is in it, changes size, so a region takes a Tab stop only while there is something to
 * scroll to. Pass the returned setter as the element's `ref`: it also works for an element that mounts later, such as a
 * dialog's body.
 */
export function useOverflow<T extends HTMLElement>(axis: 'x' | 'y' | 'both' = 'x') {
  const [el, setEl] = useState<T | null>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    if (!el) { setOverflows(false); return; }
    const check = () => setOverflows((axis !== 'y' && el.scrollWidth > el.clientWidth + 1) || (axis !== 'x' && el.scrollHeight > el.clientHeight + 1));
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(check);
    const watch = () => { sizes.disconnect(); sizes.observe(el); for (const child of Array.from(el.children)) sizes.observe(child); };
    watch();
    const content = new MutationObserver(() => { watch(); check(); });
    content.observe(el, { childList: true });
    return () => { sizes.disconnect(); content.disconnect(); };
  }, [el, axis]);
  return [setEl, overflows] as const;
}
