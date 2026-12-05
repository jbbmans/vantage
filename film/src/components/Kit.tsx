import type { CSSProperties } from 'react';
import { FONT } from '../theme';

export const Wordmark = ({ size = 34, spacing = 0.34, style }: { size?: number; spacing?: number; style?: CSSProperties }) => (
  <div style={{ fontFamily: FONT, fontSize: size, fontWeight: 600, letterSpacing: `${spacing}em`, marginRight: `-${spacing}em`, color: '#fff', ...style }}>VANTAGE</div>
);
