import type { CSSProperties } from 'react';
import { useCurrentFrame } from 'remotion';
import { easeInOut, easeOut, p } from '../lib/motion';
import { FONT } from '../theme';

/** Figures stand out in the film's accent: a number is usually the point of the sentence. */
const isFigure = (w: string) => /\d/.test(w) || /^\$/.test(w);

/** A card of on-screen text, sized from its length so a long sentence still sits on two lines. */
export function Caption({ text, from, to, accent, size, maxWidth = 1460, align = 'left', style, color = '#fff', leave = true }: {
  text: string; from: number; to: number; accent: string; size?: number; maxWidth?: number; align?: 'left' | 'center';
  style?: CSSProperties; color?: string; leave?: boolean;
}) {
  const f = useCurrentFrame();
  if (!text.trim() || f < from - 1 || f > to + 12) return null;
  const words = text.split(' ');
  const fontSize = size ?? (text.length > 78 ? 44 : text.length > 56 ? 50 : 56);
  const out = leave ? p(f, to - 8, to + 6, easeInOut) : 0;
  return (
    <div style={{
      fontFamily: FONT, fontSize, fontWeight: 600, lineHeight: 1.14, letterSpacing: '-0.028em', color, maxWidth, textAlign: align,
      opacity: 1 - out, transform: `translateY(${-out * 16}px)`, filter: out > 0.01 ? `blur(${out * 8}px)` : undefined, textWrap: 'balance', ...style,
    } as CSSProperties}>
      {words.map((w, i) => {
        const t = p(f, from + i * 1.6, from + i * 1.6 + 15, easeOut);
        const blur = (1 - t) * 10;
        return (
          <span key={i} style={{
            display: 'inline-block', whiteSpace: 'pre', opacity: t, transform: `translateY(${(1 - t) * 20}px)`,
            filter: blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : undefined, color: isFigure(w) ? accent : undefined,
          }}>{w}{i < words.length - 1 ? ' ' : ''}</span>
        );
      })}
    </div>
  );
}
