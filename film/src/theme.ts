export const FONT = "'Geist', 'Inter', ui-sans-serif, system-ui, sans-serif";
export const MONO = "'JetBrains Mono', ui-monospace, monospace";

export const W = 1920;
export const H = 1080;
export const FPS = 30;

/**
 * Paper (docs/design/DESIGN_SYSTEM.md, ADR-0064, since 2026-12-10): the application's own look, and so every film's. A
 * warm white ground, warm grey ink, cobalt for the marker and the rule, and the sans of every page title. The values are
 * the application's light tokens (src/styles/index.css).
 */
export const PAPER = {
  ground: '#f7f7f5',
  deep: '#eeede9',
  ink: '#37352f',
  inkRgb: '55,53,47',
  soft: '#6b6a66',
  line: '#dddcd8',
  cobalt: '#1f6fc5',
} as const;

/** Dress blues, the look before Paper (2026-11-17 to 2026-12-09): kept as `blues`, for comparison only. */
export const DB = {
  navy: '#0c1930',
  deep: '#060e1e',
  navy2: '#13254a',
  gold: '#deb248',
  scarlet: '#ba0c2f',
  paper: '#f5f4f0',
  soft: '#c9d2e3',
  mute: '#8c9ab4',
} as const;

export const SERIF = "'Charis SIL', 'Iowan Old Style', 'Charter', 'Bitstream Charter', 'Sitka Text', Cambria, Georgia, 'Times New Roman', serif";

/**
 * The three looks a film can be made in. The structure, camera and edit are the same in each; only the ground, the
 * ink and the accent change. `paper` is the application's own look, and the one every published film is made in.
 */
export interface Look {
  id: 'blues' | 'paper' | 'night';
  /** The frame behind the application. */
  ground: string;
  /** A slow light that drifts across the ground. */
  light: string;
  ink: string;
  soft: string;
  accent: string;
  /** The thin rule under the eyebrow and the piping's lower stripe. */
  rule: string;
  /** The caption panel and the tags that sit over the picture. */
  panel: string;
  panelLine: string;
  /** The ring around the application's window. */
  ring: string;
  /** What the spotlight lays over everything outside the action. */
  dim: string;
  shadow: string;
  title: string;
  titleWeight: number;
}

export const LOOKS: Record<Look['id'], Look> = {
  blues: {
    id: 'blues',
    ground: `linear-gradient(180deg, ${DB.navy} 0%, ${DB.deep} 100%)`,
    light: 'rgba(38,66,122,0.85)',
    ink: '#ffffff', soft: DB.soft, accent: DB.gold, rule: DB.scarlet,
    panel: 'rgba(7,15,31,0.86)', panelLine: 'rgba(222,178,72,0.30)',
    ring: 'rgba(222,178,72,0.34)', dim: 'rgba(4,10,24,0.46)',
    shadow: '0 80px 160px -40px rgba(0,0,0,0.9), 0 30px 70px -30px rgba(2,8,20,0.8)',
    title: SERIF, titleWeight: 400,
  },
  paper: {
    id: 'paper',
    ground: `linear-gradient(180deg, ${PAPER.ground} 0%, ${PAPER.deep} 100%)`,
    light: 'rgba(255,255,255,0.95)',
    ink: PAPER.ink, soft: PAPER.soft, accent: PAPER.cobalt, rule: PAPER.line,
    panel: 'rgba(255,255,255,0.94)', panelLine: `rgba(${PAPER.inkRgb},0.12)`,
    ring: `rgba(${PAPER.inkRgb},0.12)`, dim: `rgba(${PAPER.inkRgb},0.30)`,
    shadow: '0 60px 120px -40px rgba(15,15,15,0.30), 0 22px 50px -24px rgba(15,15,15,0.22)',
    title: FONT, titleWeight: 700,
  },
  night: {
    id: 'night',
    ground: 'linear-gradient(180deg, #070a12 0%, #020305 100%)',
    light: 'rgba(52,96,190,0.55)',
    ink: '#ffffff', soft: '#a9b4c8', accent: '#7fb0ff', rule: '#7fb0ff',
    panel: 'rgba(14,18,28,0.84)', panelLine: 'rgba(255,255,255,0.12)',
    ring: 'rgba(255,255,255,0.16)', dim: 'rgba(0,0,0,0.5)',
    shadow: '0 80px 160px -40px rgba(0,0,0,0.95), 0 30px 70px -30px rgba(0,0,0,0.9)',
    title: FONT, titleWeight: 600,
  },
};
