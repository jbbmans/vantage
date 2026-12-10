import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { MARK_FILLS, MARK_PATHS } from '../../shared/brand';

const PARTS = Object.keys(MARK_PATHS) as Array<keyof typeof MARK_PATHS>;

/** On paper and on dark surfaces the mark follows the theme, through --logo-ink and --logo-sight in src/styles/index.css. */
const THEMED: Record<keyof typeof MARK_PATHS, string> = { v: 'rgb(var(--logo-ink))', sight: 'rgb(var(--logo-sight))' };

/** The mark from shared/brand.ts, the same geometry as the favicon and every generated icon. `reversed` is for the navy rail and other dark panels, whatever the theme. */
export function Mark({ size = 26, reversed = false, className }: { size?: number; reversed?: boolean; className?: string }) {
  const fills = reversed ? MARK_FILLS.reversed : THEMED;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className={cn('shrink-0', className)} aria-hidden focusable="false">
      {PARTS.map((part) => <path key={part} style={{ fill: fills[part] }} d={MARK_PATHS[part]} />)}
    </svg>
  );
}

/**
 * The mark and the name, proportioned as public/brand/lockup.svg: the name at three quarters of the mark's box, a fifth
 * of the box away, in the mark's own ink.
 */
export default function Logo({
  size = 26, reversed = false, descriptor = false, className, wordClassName,
}: { size?: number; reversed?: boolean; descriptor?: boolean; className?: string; wordClassName?: string }) {
  const word: CSSProperties = { fontSize: Math.round(size * 0.75), color: reversed ? MARK_FILLS.reversed.v : THEMED.v };
  return (
    <span className={cn('inline-flex items-center', className)} style={{ gap: Math.round(size * 0.2) }}>
      <Mark size={size} reversed={reversed} />
      <span className="min-w-0">
        <span className={cn('block font-bold leading-none tracking-[-0.015em]', wordClassName)} style={word}>
          Vantage
        </span>
        {descriptor && (
          <span
            className={cn('mt-1 block font-medium leading-none', reversed ? 'text-white/70' : 'text-ink-3')}
            style={{ fontSize: Math.max(9, Math.round(size * 0.3)) }}
          >
            Performance <span aria-hidden className="text-accent">·</span> Productivity <span aria-hidden className="text-accent">·</span> Readiness
          </span>
        )}
      </span>
    </span>
  );
}
