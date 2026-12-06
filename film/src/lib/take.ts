import takesData from '../generated/takes.json';

export interface TakeFrame { src: string; t: number }
export interface Box { x: number; y: number; width: number; height: number }
export type TakeEvent =
  | { t: number; type: 'focus'; box: Box; zoom: number; ease: number }
  | { t: number; type: 'wide'; ease: number }
  | { t: number; type: 'move'; x: number; y: number; dur: number }
  | { t: number; type: 'click'; x: number; y: number }
  | { t: number; type: 'key'; key: string }
  | { t: number; type: 'cut' }
  | { t: number; type: 'char'; ch: string };
export interface Take { film: string; scene: string; duration: number; view: { width: number; height: number }; cursor0: { x: number; y: number }; frames: TakeFrame[]; events: TakeEvent[] }

export const TAKES = takesData as unknown as Record<string, Take>;
export const takeOf = (key: string) => {
  const t = TAKES[key];
  if (!t) throw new Error(`No take ${key}; run tools/shots.mjs`);
  return t;
};

export const VW = 1440;
export const VH = 810;
const DISSOLVE = 0.32;

const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; };

export function framesAt(take: Take, t: number) {
  let i = 0;
  for (let k = 0; k < take.frames.length; k++) if (take.frames[k].t <= t + 1e-6) i = k;
  const current = take.frames[i];
  let under: TakeFrame | null = null;
  let mix = 1;
  for (const e of take.events) {
    if (e.type !== 'cut' || e.t > t || t - e.t > DISSOLVE) continue;
    let j = -1;
    for (let k = 0; k < take.frames.length; k++) if (take.frames[k].t < e.t - 1e-6) j = k;
    if (j >= 0 && take.frames[j].src !== current.src) { under = take.frames[j]; mix = smooth((t - e.t) / DISSOLVE); }
  }
  return { current, under, mix };
}

export interface Cam { z: number; cx: number; cy: number }
export const WIDE: Cam = { z: 1, cx: VW / 2, cy: VH / 2 };

/**
 * The stage: the application's window, 1520 by 855 on the 1920 by 1080 frame, and the camera that moves the whole
 * window. Wide, the window sits whole on the ground; pushed in, the window grows past the edges of the frame and the
 * point of the action sits a little above the middle, clear of the caption panel. The capture is at twice the pixels,
 * so the picture stays sharp up to the furthest push.
 */
export const STAGE = { x: 200, y: 92, w: 1520, h: 855, frameW: 1920, frameH: 1080, maxZoom: 1.8 } as const;
export const K = STAGE.w / VW;
const AX = STAGE.x + STAGE.w / 2;
const WIDE_Y = STAGE.y + STAGE.h / 2;
const FOCUS_Y = 440;

/** Where the camera's point lands on the frame: the window's centre, wide, and higher once it pushes in. */
export const anchorOf = (z: number) => ({ x: AX, y: WIDE_Y - (WIDE_Y - FOCUS_Y) * Math.min(1, Math.max(0, (z - 1) / 0.2)) });

/** Keep the window's edges no further inside the frame than they sit when wide. */
function clampCam(z: number, cx: number, cy: number): Cam {
  const a = anchorOf(z);
  const s = z * K;
  const minX = (a.x - STAGE.x) / s; const maxX = VW - (STAGE.x + STAGE.w - a.x) / s;
  const minY = (a.y - STAGE.y) / s; const maxY = VH - (STAGE.y + STAGE.h - a.y) / s;
  return { z, cx: minX > maxX ? VW / 2 : Math.min(maxX, Math.max(minX, cx)), cy: minY > maxY ? VH / 2 : Math.min(maxY, Math.max(minY, cy)) };
}

function targetOf(e: TakeEvent): Cam {
  if (e.type !== 'focus') return WIDE;
  const b = e.box;
  const want = 1 + (e.zoom - 1) * 0.9;
  const fit = Math.min((STAGE.frameW * 0.86) / (b.width * K), (STAGE.frameH * 0.66) / (b.height * K));
  const z = Math.max(1, Math.min(want, STAGE.maxZoom, fit));
  return clampCam(z, b.x + b.width / 2, b.y + b.height / 2);
}
const mixCam = (a: Cam, b: Cam, k: number): Cam => ({
  z: Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * k),
  cx: a.cx + (b.cx - a.cx) * k,
  cy: a.cy + (b.cy - a.cy) * k,
});

type CamEvent = Extract<TakeEvent, { type: 'focus' | 'wide' }>;
const camEvents = (take: Take) => take.events.filter((e) => e.type === 'focus' || e.type === 'wide') as CamEvent[];

export function cameraAt(take: Take, t: number, start: Cam = WIDE): Cam {
  const evs = camEvents(take);
  let from = start;
  let prev: CamEvent | null = null;
  const at = (ev: CamEvent, time: number, f: Cam) => mixCam(f, targetOf(ev), smooth((time - ev.t) / Math.max(ev.ease, 1e-3)));
  for (const e of evs) {
    if (e.t > t) break;
    if (prev) from = at(prev, e.t, from);
    prev = e;
  }
  return prev ? at(prev, t, from) : start;
}

/** The camera a take ends on, so the next take can begin there. */
export const endCamera = (take: Take, start: Cam = WIDE) => cameraAt(take, take.duration, start);

/** Where an application point lands on the frame under a camera. */
export function toFrame(cam: Cam, x: number, y: number) {
  const a = anchorOf(cam.z);
  const s = cam.z * K;
  return { x: a.x + (x - cam.cx) * s, y: a.y + (y - cam.cy) * s };
}

export interface Spot { box: Box; k: number }
const mixBox = (a: Box, b: Box, k: number): Box => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, width: a.width + (b.width - a.width) * k, height: a.height + (b.height - a.height) * k });

/**
 * The spotlight: what the camera is looking at stays lit, and the rest of the window dims, as the camera arrives. It
 * follows the camera from one focus to the next and lifts when the camera goes wide. A focus that covers most of the
 * window lights nothing.
 */
type SpotEvent = CamEvent | Extract<TakeEvent, { type: 'cut' }>;

/** A cut changes the screen, so whatever was lit before it fades with the dissolve until the camera finds something new. */
export function spotAt(take: Take, t: number, start: Spot | null = null): Spot | null {
  const apply = (ev: SpotEvent, time: number, from: Spot | null): Spot | null => {
    const k = smooth((time - ev.t) / Math.max(ev.type === 'cut' ? DISSOLVE : ev.ease, 1e-3));
    const lit = ev.type === 'focus' && ev.box.width * ev.box.height <= VW * VH * 0.3;
    if (!lit) return from ? { box: from.box, k: from.k * (1 - k) } : null;
    if (!from || from.k < 0.01) return { box: ev.box, k };
    return { box: mixBox(from.box, ev.box, k), k: from.k + (1 - from.k) * k };
  };
  let base = start;
  let prev: SpotEvent | null = null;
  for (const e of take.events) {
    if (e.type !== 'focus' && e.type !== 'wide' && e.type !== 'cut') continue;
    if (e.t > t) break;
    if (prev) base = apply(prev, e.t, base);
    prev = e;
  }
  return prev ? apply(prev, t, base) : base;
}

export const endSpot = (take: Take, start: Spot | null = null) => spotAt(take, take.duration, start);

/** Pointer at time t: position, press (0..1), and how visible it is. */
export function cursorAt(take: Take, t: number) {
  let x = take.cursor0.x; let y = take.cursor0.y;
  const moves = take.events.filter((e) => e.type === 'move') as Array<Extract<TakeEvent, { type: 'move' }>>;
  for (const m of moves) {
    if (m.t > t) break;
    const k = Math.min(1, (t - m.t) / Math.max(m.dur, 1e-3));
    const eased = smooth(k);
    x += (m.x - x) * eased; y += (m.y - y) * eased;
  }
  const pointerEvents = take.events.filter((e) => e.type === 'move' || e.type === 'click');
  let visible = 0;
  if (pointerEvents.length) {
    const first = pointerEvents[0].t;
    const last = Math.max(...pointerEvents.map((e) => (e.type === 'move' ? e.t + e.dur : e.t)));
    const fadeIn = smooth((t - (first - 0.35)) / 0.3);
    const fadeOut = 1 - smooth((t - (last + 1.6)) / 0.5);
    visible = Math.min(fadeIn, fadeOut);
  }
  let press = 0;
  const ripples: Array<{ x: number; y: number; k: number }> = [];
  for (const e of take.events) {
    if (e.type !== 'click' || e.t > t + 0.001) continue;
    const dt = t - e.t;
    if (dt < 0.22) press = Math.max(press, Math.sin((dt / 0.22) * Math.PI));
    if (dt < 0.6) ripples.push({ x: e.x, y: e.y, k: dt / 0.6 });
  }
  return { x, y, press, visible, ripples };
}

export function keysAt(take: Take, t: number) {
  return (take.events.filter((e) => e.type === 'key') as Array<Extract<TakeEvent, { type: 'key' }>>)
    .filter((e) => t >= e.t - 0.15 && t <= e.t + 1.3)
    .map((e) => ({ key: e.key, k: (t - (e.t - 0.15)) / 1.45, pressed: t >= e.t && t <= e.t + 0.18 }));
}
