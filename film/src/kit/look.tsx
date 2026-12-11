import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Img, Sequence, getInputProps, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Keycap, Pointer, Ripple } from '../components/Cursor';
import { Wordmark } from '../components/Kit';
import { Mark } from '../components/Mark';
import { easeIn, easeInOut, easeOut, land, p } from '../lib/motion';
import { K, STAGE, VH, VW, WIDE, cameraAt, cursorAt, endCamera, endSpot, framesAt, keysAt, spotAt, takeOf, toFrame, type Cam, type Spot } from '../lib/take';
import type { TScene } from '../timeline';
import { FONT, LOOKS, MONO, type Look } from '../theme';
import { EDIT } from './standard';

/**
 * The film kit's look, shared by the trailer and every chapter. The application fills most of the frame in one window
 * on the ground; the camera moves the whole window to follow the action and a spotlight keeps the action lit. Over the
 * picture sit only the eyebrow and the step count at the top and the words at the bottom. "Demo data" stands at the
 * top whenever the application is on screen.
 */

export const OVERLAP = EDIT.dissolveFrames;
const TOP = 46;
const SIDE = STAGE.x;
/** Frames the application's window takes to leave; the tracker, and its "Demo data", leave over the same frames. */
const LEAVE = 24;

export const useLook = (): Look => {
  const id = (getInputProps() as { look?: string }).look;
  // Paper is the application's look, so it is every film's unless a draft asks for another (--look=).
  return LOOKS[id as Look['id']] ?? LOOKS.paper;
};

export function Ground() {
  const L = useLook();
  const f = useCurrentFrame();
  const x = 50 + Math.sin(f / 300) * 9;
  const y = -14 + Math.cos(f / 380) * 5;
  const dots = L.id === 'paper' ? 'rgba(55,53,47,0.06)' : 'rgba(255,255,255,0.045)';
  return (
    <AbsoluteFill style={{ background: L.ground }}>
      <AbsoluteFill style={{ background: `radial-gradient(1500px 820px at ${x}% ${y}%, ${L.light}, transparent 72%)` }} />
      <AbsoluteFill style={{
        backgroundImage: `radial-gradient(${dots} 1.2px, transparent 1.4px)`, backgroundSize: '30px 30px',
        maskImage: 'radial-gradient(ellipse 80% 70% at 50% 40%, black 20%, transparent 85%)',
        WebkitMaskImage: 'radial-gradient(ellipse 80% 70% at 50% 40%, black 20%, transparent 85%)',
      }} />
    </AbsoluteFill>
  );
}

/** The accent rule over the look's own line, drawn out from the left: cobalt over a hairline grey in Paper. */
export function Piping({ width, at = 0, style }: { width: number; at?: number; style?: CSSProperties }) {
  const L = useLook();
  const f = useCurrentFrame();
  const k = p(f, at, at + 28, easeInOut);
  return (
    <div style={{ width: width * k, ...style }}>
      <div style={{ height: 2, background: L.accent }} />
      <div style={{ height: 2 }} />
      <div style={{ height: 4, background: L.rule }} />
    </div>
  );
}

const sanitize = (s: string) => s.replace(/[^a-z0-9]/gi, '-');

/** One take in the window, under its own camera, with the pointer, the clicks, the keys and the spotlight. */
function Shot({ takeKey, startCam, startSpot, offset, fadeIn, push, drift = 0 }: {
  takeKey: string; startCam: Cam; startSpot: Spot | null; offset: number; fadeIn: boolean; push: number; drift?: number;
}) {
  const L = useLook();
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const take = takeOf(takeKey);
  const t = Math.min(take.duration, Math.max(0, f / fps + offset));
  const { current, under, mix } = framesAt(take, t);
  const cam = cameraAt(take, t, startCam);
  const spot = spotAt(take, t, startSpot);
  const cur = cursorAt(take, t);
  const keys = keysAt(take, t);
  const s = cam.z * K;
  const o = toFrame(cam, 0, 0);
  const radius = 14 * cam.z;
  const k = fadeIn ? p(f, 0, OVERLAP - 1, easeInOut) : 1;
  const enter = push ? (1 - k) * push : 0;
  const pointer = toFrame(cam, cur.x, cur.y);
  const mask = `spot-${sanitize(takeKey)}`;
  const turn = drift ? drift * (1 - 0.6 * Math.min(1, t / Math.max(take.duration, 1e-3))) : 0;
  const moves = [enter ? `translateX(${enter}px)` : '', turn ? `perspective(2400px) rotateY(${turn}deg)` : ''].join(' ').trim();

  return (
    <AbsoluteFill style={{ opacity: k, transform: moves || undefined, filter: enter > 0.5 ? `blur(${enter / 18}px)` : undefined }}>
      <div style={{ position: 'absolute', left: o.x, top: o.y, width: VW * s, height: VH * s, borderRadius: radius, boxShadow: `0 0 0 1px ${L.ring}, ${L.shadow}` }} />
      <div style={{ position: 'absolute', left: o.x, top: o.y, width: VW * s, height: VH * s, borderRadius: radius, overflow: 'hidden', background: '#f5f4f0' }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: VW, height: VH, transformOrigin: '0 0', transform: `scale(${s})` }}>
          {under && <Img src={staticFile(under.src)} style={{ position: 'absolute', inset: 0, width: VW, height: VH }} />}
          <Img src={staticFile(current.src)} style={{ position: 'absolute', inset: 0, width: VW, height: VH, opacity: under ? mix : 1 }} />
          {spot && spot.k > 0.01 && (
            <svg width={VW} height={VH} style={{ position: 'absolute', inset: 0 }}>
              <defs>
                <filter id={`${mask}-f`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation={22} /></filter>
                <mask id={mask}>
                  <rect width={VW} height={VH} fill="white" />
                  <rect x={spot.box.x} y={spot.box.y} width={spot.box.width} height={spot.box.height} rx={22} fill="black" filter={`url(#${mask}-f)`} />
                </mask>
              </defs>
              <rect width={VW} height={VH} fill={L.dim} opacity={spot.k} mask={`url(#${mask})`} />
            </svg>
          )}
        </div>
      </div>
      {cur.ripples.map((r, i) => {
        const at = toFrame(cam, r.x, r.y);
        return <Ripple key={i} x={at.x} y={at.y} k={r.k} size={38} color={L.accent} />;
      })}
      <Pointer x={pointer.x} y={pointer.y} size={34} press={cur.press} opacity={cur.visible} />
      {keys.map((key, i) => <Keycap key={i} label={key.key} k={key.k} pressed={key.pressed} />)}
    </AbsoluteFill>
  );
}

/** Everything on the stage moves together: it rises in, tilted back, and at the end it steps back and fades. */
function Rise({ leaveAt, children }: { leaveAt: number; children: ReactNode }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const k = land(f, fps, 0, 22);
  const out = p(f, leaveAt, leaveAt + LEAVE, easeIn);
  return (
    <AbsoluteFill style={{ perspective: 2200 }}>
      <AbsoluteFill style={{
        transform: `translateY(${(1 - k) * 300 + out * 30}px) rotateX(${(1 - k) * 18}deg) scale(${(0.9 + 0.1 * k) * (1 - out * 0.06)})`,
        transformOrigin: '50% 100%', opacity: Math.min(1, k * 1.8) * (1 - out), filter: out > 0.01 ? `blur(${out * 10}px)` : undefined,
      }}>{children}</AbsoluteFill>
    </AbsoluteFill>
  );
}

/**
 * The application's takes, one per scene, rising in `lead` frames before the first scene and leaving when the end card
 * arrives. `carry` runs the camera and the spotlight on from one take into the next, so a chapter reads as one
 * continuous move; without it (the trailer) every take starts wide and pushes in from the side.
 */
export function Window({ film, shots, lead, endFrom, carry }: { film: string; shots: TScene[]; lead: number; endFrom: number; carry: boolean }) {
  const { fps } = useVideoConfig();
  const from = shots[0].from - lead;
  const cams: Cam[] = [];
  const spots: (Spot | null)[] = [];
  let cam: Cam = WIDE;
  let spot: Spot | null = null;
  for (const s of shots) {
    const take = takeOf(`${film}/${s.id}`);
    cams.push(carry ? cam : WIDE);
    spots.push(carry ? spot : null);
    cam = endCamera(take, carry ? cam : WIDE);
    spot = endSpot(take, carry ? spot : null);
  }
  return (
    <Sequence from={from} durationInFrames={endFrom - from + 30} name="window">
      <Rise leaveAt={endFrom - from}>
        {shots.map((s, i) => {
          const early = i === 0 ? lead : 0;
          return (
            <Sequence key={s.id} from={s.from - from - early} durationInFrames={s.to - s.from + early + (i < shots.length - 1 ? OVERLAP : 30)} name={s.id}>
              <Shot takeKey={`${film}/${s.id}`} startCam={cams[i]} startSpot={spots[i]} offset={-early / fps} fadeIn={i > 0} push={carry ? 0 : 140} drift={carry ? 0 : (i % 2 ? -5 : 5)} />
            </Sequence>
          );
        })}
      </Rise>
    </Sequence>
  );
}

/** Figures carry the accent: a number is usually the point of the sentence. */
const isFigure = (w: string) => /\d/.test(w) || /^\$/.test(w);

function Line({ text, at, size, color, accent, style }: { text: string; at: number; size: number; color: string; accent: string; style?: CSSProperties }) {
  const f = useCurrentFrame();
  const words = text.split(' ');
  return (
    <div style={{ fontFamily: FONT, fontSize: size, fontWeight: 600, lineHeight: 1.18, letterSpacing: '-0.022em', color, textWrap: 'balance', ...style } as CSSProperties}>
      {words.map((w, i) => {
        const k = p(f, at + i * 0.9, at + i * 0.9 + 10, easeOut);
        return (
          <span key={i} style={{ display: 'inline-block', whiteSpace: 'pre', opacity: k, transform: `translateY(${(1 - k) * 10}px)`, filter: k < 0.98 ? `blur(${((1 - k) * 6).toFixed(2)}px)` : undefined, color: isFigure(w) ? accent : undefined }}>
            {w}{i < words.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </div>
  );
}

const nowIn = (shots: TScene[], frame: number) => [...shots].reverse().find((s) => frame >= s.from) ?? shots[0];

/**
 * The words, in one panel at the foot of the frame: the step (its number and name) over the card. The panel stays for
 * the whole film; the step and the card change inside it.
 */
export function Captions({ shots, steps, step }: { shots: TScene[]; steps: TScene[]; step: (s: TScene) => string | null }) {
  const L = useLook();
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const origin = shots[0].from;
  const end = shots[shots.length - 1].to;
  const now = origin + f;
  const scene = nowIn(shots, now);
  const card = [...scene.cards].reverse().find((c) => now >= c.from) ?? scene.cards[0];
  const rise = land(f, fps, 6, 20);
  const leave = p(now, end - 10, end + 4, easeIn);
  const swap = p(now, card.from - 2, card.from + 6, easeOut);
  const cardOut = card.to >= end ? 0 : p(now, card.to - 6, card.to, easeIn);
  const label = step(scene);
  const n = steps.indexOf(scene) + 1;
  const labelIn = p(now, scene.from - 2, scene.from + 8, easeOut);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{
        position: 'absolute', left: 320, width: 1280, bottom: 30, padding: '15px 28px 18px', borderRadius: 20,
        background: L.panel, boxShadow: `0 0 0 1px ${L.panelLine}, 0 24px 60px -24px rgba(0,0,0,0.6)`, backdropFilter: 'blur(18px)',
        opacity: Math.min(1, rise * 1.4) * (1 - leave), transform: `translateY(${(1 - rise) * 40 + leave * 20}px)`,
      }}>
        {label && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, opacity: labelIn, transform: `translateY(${(1 - labelIn) * 6}px)` }}>
            <span style={{ fontFamily: MONO, fontSize: 15, fontWeight: 600, letterSpacing: '0.08em', color: L.accent }}>{`STEP ${n} OF ${steps.length}`}</span>
            <span style={{ width: 18, height: 2, background: L.accent, opacity: 0.7 }} />
            <span style={{ fontFamily: FONT, fontSize: 17, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: L.soft }}>{label}</span>
          </div>
        )}
        <div key={card.from} style={{ opacity: swap * (1 - cardOut), minHeight: 44, display: 'flex', alignItems: 'center' }}>
          <Line text={card.text} at={card.from - origin + 2} size={card.text.length > 96 ? 33 : 37} color={L.ink} accent={L.accent} />
        </div>
      </div>
    </AbsoluteFill>
  );
}

/**
 * The trailer's words: a headline at the foot of the frame over a shade, under the outcome it belongs to.
 */
export function Headlines({ shots, kicker }: { shots: TScene[]; kicker: (s: TScene) => ReactNode }) {
  const L = useLook();
  const f = useCurrentFrame();
  const origin = shots[0].from;
  const end = shots[shots.length - 1].to;
  const now = origin + f;
  const scene = nowIn(shots, now);
  const card = [...scene.cards].reverse().find((c) => now >= c.from) ?? scene.cards[0];
  const on = p(f, 4, 20) * (1 - p(now, end - 10, end + 2));
  const swap = p(now, card.from - 2, card.from + 6, easeOut);
  const cardOut = card.to >= end ? 0 : p(now, card.to - 6, card.to, easeIn);
  const kickIn = p(now, scene.from - 2, scene.from + 10, easeOut);
  const shade = L.id === 'paper' ? 'rgba(247,247,245,0.94)' : 'rgba(3,8,18,0.9)';
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', opacity: on }}>
      <AbsoluteFill style={{ background: `linear-gradient(180deg, transparent 52%, ${shade} 88%)` }} />
      <div style={{ position: 'absolute', left: SIDE, right: SIDE, bottom: 64 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, fontFamily: FONT, fontSize: 18, fontWeight: 600, letterSpacing: '0.22em', textTransform: 'uppercase', color: L.accent, opacity: kickIn, transform: `translateX(${(1 - kickIn) * -20}px)` }}>
          <span style={{ width: 34, height: 2, background: L.accent }} />{kicker(scene)}
        </div>
        <div key={card.from} style={{ opacity: swap * (1 - cardOut), maxWidth: 1380 }}>
          <Line text={card.text} at={card.from - origin + 2} size={card.text.length > 84 ? 48 : 56} color={L.ink} accent={L.accent} style={{ letterSpacing: '-0.03em', lineHeight: 1.1 }} />
        </div>
      </div>
    </AbsoluteFill>
  );
}

export function DemoData() {
  const L = useLook();
  return (
    <span style={{ fontFamily: FONT, fontSize: 15, fontWeight: 500, letterSpacing: '0.06em', color: L.soft, display: 'flex', alignItems: 'center', gap: 9, padding: '6px 12px', borderRadius: 999, background: 'rgba(127,127,127,0.12)' }}>
      <span style={{ width: 6, height: 6, borderRadius: 3, background: L.accent }} />Demo data
    </span>
  );
}

/**
 * Over the top of the picture: the eyebrow on the left (the film, or what this part of it is), and on the right one
 * mark per step, the count and "Demo data". It takes the window's `lead` and `endFrom`, so it comes in with the
 * application and leaves with it: nothing from the application is on screen without "Demo data".
 */
export function Tracker({ shots, steps, label, lead, endFrom }: { shots: TScene[]; steps: TScene[]; label: (current: TScene, n: number) => ReactNode; lead: number; endFrom: number }) {
  const from = shots[0].from - lead;
  return (
    <Sequence from={from} durationInFrames={endFrom - from + LEAVE} name="tracker">
      <TrackerBar shots={shots} steps={steps} label={label} from={from} leaveAt={endFrom - from} />
    </Sequence>
  );
}

function TrackerBar({ shots, steps, label, from, leaveAt }: { shots: TScene[]; steps: TScene[]; label: (current: TScene, n: number) => ReactNode; from: number; leaveAt: number }) {
  const L = useLook();
  const f = useCurrentFrame();
  const o = p(f, 0, 6) * (1 - p(f, leaveAt, leaveAt + LEAVE, easeIn));
  const now = Math.max(from + f, shots[0].from);
  const current = nowIn(shots, now);
  const done = steps.filter((s) => now >= s.from).length;
  const swap = current === shots[0] ? 1 : p(now - current.from, 0, 10, easeOut);
  return (
    <AbsoluteFill style={{ opacity: o, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: SIDE - 16, top: TOP - 22, height: 44, padding: '0 18px', borderRadius: 999, background: L.panel, boxShadow: `0 0 0 1px ${L.panelLine}, 0 12px 30px -14px rgba(0,0,0,0.5)`, backdropFilter: 'blur(14px)', display: 'flex', alignItems: 'center', gap: 14, fontFamily: FONT, fontSize: 15, fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', color: L.accent }}>
        <span style={{ width: 24, height: 2, background: L.accent }} />
        <span style={{ opacity: swap, transform: `translateY(${(1 - swap) * 8}px)`, display: 'flex', gap: 14 }}>{label(current, steps.indexOf(current) + 1)}</span>
      </div>
      <div style={{ position: 'absolute', right: SIDE - 16, top: TOP - 22, height: 44, padding: '0 8px 0 20px', borderRadius: 999, background: L.panel, boxShadow: `0 0 0 1px ${L.panelLine}, 0 12px 30px -14px rgba(0,0,0,0.5)`, backdropFilter: 'blur(14px)', display: 'flex', alignItems: 'center', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} aria-hidden>
          {steps.map((s, i) => {
            const fill = p(now, s.from, s.from + 12, easeOut);
            return (
              <span key={s.id} style={{ position: 'relative', width: 26, height: 4, borderRadius: 2, background: L.id === 'paper' ? 'rgba(55,53,47,0.14)' : 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                <span style={{ position: 'absolute', inset: 0, width: `${(i < done ? fill : 0) * 100}%`, background: L.accent }} />
              </span>
            );
          })}
        </div>
        <span style={{ fontFamily: MONO, fontSize: 15, color: L.soft, letterSpacing: '0.06em', minWidth: 58, textAlign: 'right' }}>{String(done).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}</span>
        <DemoData />
      </div>
    </AbsoluteFill>
  );
}

/** A number in the eyebrow's mono, then words: "01  Marine dashboard". */
export const Eyebrow = ({ n, children }: { n?: string; children: ReactNode }) => (
  <>{n && <span style={{ fontFamily: MONO, letterSpacing: '0.08em' }}>{n}</span>}<span>{children}</span></>
);

/**
 * A chapter's opening: the eyebrow and the title on the left, and on the right what the guide covers, one step at a
 * time. It slides away as the window rises in.
 */
export function Intro({ out, eyebrow, title, steps }: { out: number; eyebrow: string; title: string; steps: string[] }) {
  const L = useLook();
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const leave = p(f, out, out + 14, easeInOut);
  const rise = (at: number) => ({ opacity: p(f, at, at + 14), transform: `translateY(${(1 - p(f, at, at + 18)) * 16}px)` });
  return (
    <AbsoluteFill style={{ opacity: 1 - leave, transform: `translateY(${-leave * 60}px)`, filter: leave > 0.01 ? `blur(${leave * 8}px)` : undefined }}>
      <div style={{ position: 'absolute', left: SIDE, top: 300, width: 820 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, ...rise(2) }}>
          <div style={{ transform: `scale(${0.9 + 0.1 * land(f, fps, 0, 20)})` }}><Mark size={66} at={0} ink={L.id === 'paper' ? L.ink : undefined} /></div>
          <span style={{ fontFamily: FONT, fontSize: 19, fontWeight: 600, letterSpacing: '0.22em', textTransform: 'uppercase', color: L.accent }}>{eyebrow}</span>
        </div>
        <div style={{ marginTop: 34, fontFamily: L.title, fontSize: 124, fontWeight: L.titleWeight, letterSpacing: '-0.02em', lineHeight: 1.02, color: L.ink, ...rise(6) }}>{title}</div>
        <Piping width={280} at={14} style={{ marginTop: 40 }} />
      </div>
      <div style={{ position: 'absolute', left: 1120, top: 318, width: 600 }}>
        <div style={{ fontFamily: FONT, fontSize: 16, fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', color: L.soft, ...rise(14) }}>In this guide</div>
        <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column' }}>
          {steps.map((s, i) => (
            <div key={s} style={{ display: 'flex', alignItems: 'baseline', gap: 22, padding: '15px 0', borderTop: `1px solid ${L.panelLine}`, ...rise(18 + i * 4) }}>
              <span style={{ fontFamily: MONO, fontSize: 17, fontWeight: 600, color: L.accent, minWidth: 28 }}>{String(i + 1).padStart(2, '0')}</span>
              <span style={{ fontFamily: FONT, fontSize: 31, fontWeight: 500, letterSpacing: '-0.015em', color: L.ink }}>{s}</span>
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** The trailer's title: the mark, then the wordmark with a light passing over it, over the piping. */
export function TitleCard({ out }: { out: number }) {
  const L = useLook();
  const f = useCurrentFrame();
  const leave = p(f, out, out + 12, easeInOut);
  const bloom = p(f, 0, 50, easeOut);
  const sweep = p(f, 10, 46, easeInOut);
  return (
    <AbsoluteFill style={{ opacity: 1 - leave, filter: leave > 0.01 ? `blur(${leave * 8}px)` : undefined }}>
      <AbsoluteFill style={{ background: `radial-gradient(760px 420px at 50% 44%, ${L.light}, transparent 70%)`, opacity: bloom * 0.7 }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ marginTop: -60 }}><Mark size={170} at={1} ink={L.id === 'paper' ? L.ink : undefined} /></div>
        <div style={{ marginTop: 46, position: 'relative', opacity: p(f, 10, 26), transform: `translateY(${(1 - p(f, 10, 30)) * 14}px)` }}>
          <Wordmark size={64} spacing={0.36} style={{ color: L.ink }} />
          <div style={{ position: 'absolute', inset: '-10px -40px', background: `linear-gradient(100deg, transparent ${sweep * 120 - 30}%, rgba(255,255,255,0.55) ${sweep * 120 - 15}%, transparent ${sweep * 120}%)`, mixBlendMode: 'overlay' }} />
        </div>
        <Piping width={360} at={18} style={{ marginTop: 34 }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** The end card: the mark, the wordmark and the film's name. Nothing else; it fades to black. */
export function EndCard({ name }: { name: string }) {
  const L = useLook();
  const f = useCurrentFrame();
  const { durationInFrames: d } = useVideoConfig();
  const black = p(f, d - EDIT.fadeOutFrames - 1, d - 1, easeInOut);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ marginTop: -50 }}><Mark size={132} at={6} ink={L.id === 'paper' ? L.ink : undefined} /></div>
        <div style={{ marginTop: 40, opacity: p(f, 16, 32), transform: `translateY(${(1 - p(f, 16, 36)) * 14}px)` }}><Wordmark size={46} spacing={0.36} style={{ color: L.ink }} /></div>
        <div style={{ marginTop: 22, fontFamily: FONT, fontSize: 22, color: L.soft, letterSpacing: '0.04em', opacity: p(f, 24, 40) }}>{name}</div>
        <Piping width={300} at={24} style={{ marginTop: 28 }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: '#000', opacity: black }} />
    </AbsoluteFill>
  );
}
