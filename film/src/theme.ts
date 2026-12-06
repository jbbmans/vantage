export const FONT = "'Geist', 'Inter', ui-sans-serif, system-ui, sans-serif";
export const MONO = "'JetBrains Mono', ui-monospace, monospace";

export const W = 1920;
export const H = 1080;
export const FPS = 30;

/**
 * Dress blues (docs/design/DESIGN_SYSTEM.md, since 2026-11-17): the application's own frame, for every film. The coat's
 * navy, gold for the marker and the eyebrow, scarlet kept to the piping, and the book serif of every page title.
 */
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
 * ink and the accent change. `blues` is the application's own dress blues.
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
    ground: 'linear-gradient(180deg, #f6f4ee 0%, #e9e6dc 100%)',
    light: 'rgba(255,255,255,0.95)',
    ink: DB.navy, soft: '#4b5871', accent: '#9a7417', rule: DB.scarlet,
    panel: 'rgba(255,255,255,0.92)', panelLine: 'rgba(12,25,48,0.12)',
    ring: 'rgba(12,25,48,0.12)', dim: 'rgba(12,25,48,0.34)',
    shadow: '0 60px 120px -40px rgba(12,25,48,0.45), 0 22px 50px -24px rgba(12,25,48,0.35)',
    title: SERIF, titleWeight: 400,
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
