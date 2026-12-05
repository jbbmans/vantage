import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import { Caption } from '../components/Caption';
import { Wordmark } from '../components/Kit';
import { Mark } from '../components/Mark';
import { Screen } from '../components/Screen';
import { easeIn, easeInOut, easeOut, land, p } from '../lib/motion';
import { VH, VW, type Cam } from '../lib/take';
import { localCards, type TScene } from '../timeline';
import { DB, FONT, MONO, SERIF } from '../theme';
import { EDIT } from './standard';

/**
 * The film kit's look (dress blues, docs/design/DESIGN_SYSTEM.md), shared by the trailer and every chapter: the coat's
 * navy, gold for the eyebrow, the figures and the marks, scarlet kept to the piping, the book serif for titles, and the
 * application in one plate with a gold hairline and no browser chrome. "Demo data" stands beside the count whenever the
 * application is on screen.
 */

export const PLATE_W = 1400;
export const PLATE_H = (VH * PLATE_W) / VW;
export const PLATE_X = (1920 - PLATE_W) / 2;
export const PLATE_Y = 236;
const PIPING_Y = 212;
const WORDS_Y = 96;
const MASTHEAD_Y = 52;
export const OVERLAP = EDIT.dissolveFrames;

export function Ground() {
  const f = useCurrentFrame();
  const drift = Math.sin(f / 240) * 3;
  return (
    <AbsoluteFill style={{
      background: `radial-gradient(1500px 760px at ${50 + drift}% -8%, rgba(26,48,92,0.95), rgba(12,25,48,0.6) 46%, transparent 76%),
        radial-gradient(900px 420px at 12% 104%, rgba(222,178,72,0.07), transparent 70%),
        linear-gradient(180deg, ${DB.navy} 0%, ${DB.deep} 100%)`,
    }} />
  );
}

/** The gold rule over the scarlet stripe, drawn out from the left. */
export function Piping({ width, at = 0, style }: { width: number; at?: number; style?: CSSProperties }) {
  const f = useCurrentFrame();
  const k = p(f, at, at + 28, easeInOut);
  return (
    <div style={{ width: width * k, ...style }}>
      <div style={{ height: 2, background: DB.gold }} />
      <div style={{ height: 2 }} />
      <div style={{ height: 4, background: DB.scarlet }} />
    </div>
  );
}

/** Everything in the window moves together: it rises in, and at the end it steps back and fades. */
function Stage({ leaveAt, children }: { leaveAt: number; children: ReactNode }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const k = land(f, fps, 0, 20);
  const out = p(f, leaveAt, leaveAt + 24, easeIn);
  return (
    <AbsoluteFill style={{
      transform: `translateY(${(1 - k) * 380 + out * 36}px) scale(${1 - out * 0.06})`, transformOrigin: '50% 60%',
      opacity: Math.min(1, k * 1.6) * (1 - out), filter: out > 0.01 ? `blur(${out * 10}px)` : undefined,
    }}>{children}</AbsoluteFill>
  );
}

function Plate() {
  return (
    <div style={{
      position: 'absolute', left: PLATE_X - 1, top: PLATE_Y - 1, width: PLATE_W + 2, height: PLATE_H + 2, borderRadius: 10,
      boxShadow: '0 0 0 1px rgba(222,178,72,0.32), 0 70px 150px -50px rgba(0,0,0,0.85), 0 26px 60px -30px rgba(2,8,20,0.75)',
    }} />
  );
}

function Footage({ takeKey, startCam, fadeIn, offset }: { takeKey: string; startCam: Cam; fadeIn: boolean; offset: number }) {
  const f = useCurrentFrame();
  const o = fadeIn ? p(f, 0, OVERLAP - 1, easeInOut) : 1;
  return (
    <div style={{ position: 'absolute', left: PLATE_X, top: PLATE_Y, width: PLATE_W, height: PLATE_H, borderRadius: 9, overflow: 'hidden', opacity: o }}>
      <Screen take={takeKey} width={PLATE_W} startCam={startCam} chrome={false} radius={0} offset={offset} />
    </div>
  );
}

/**
 * The application's takes, one per scene, in one plate that rises in `lead` frames before the first scene and leaves
 * when the end card arrives. Each take dissolves into the next.
 */
export function Window({ film, shots, starts, lead, endFrom }: { film: string; shots: TScene[]; starts: Cam[]; lead: number; endFrom: number }) {
  const { fps } = useVideoConfig();
  const from = shots[0].from - lead;
  return (
    <Sequence from={from} durationInFrames={endFrom - from + 30} name="window">
      <Stage leaveAt={endFrom - from}>
        <Plate />
        {shots.map((s, i) => {
          const early = i === 0 ? lead : 0;
          return (
            <Sequence key={s.id} from={s.from - from - early} durationInFrames={s.to - s.from + early + (i < shots.length - 1 ? OVERLAP : 30)} name={s.id}>
              <Footage takeKey={`${film}/${s.id}`} startCam={starts[i]} fadeIn={i > 0} offset={-early / fps} />
            </Sequence>
          );
        })}
      </Stage>
    </Sequence>
  );
}

/** Each scene's cards above the plate, figures in gold. */
export function Words({ shots }: { shots: TScene[] }) {
  return (
    <>
      {shots.map((s, i) => (
        <Sequence key={`c-${s.id}`} from={s.from} durationInFrames={s.to - s.from + 14} name={`words ${s.id}`}>
          {localCards(s).map((c, k) => (
            <div key={k} style={{ position: 'absolute', left: PLATE_X, top: WORDS_Y, width: PLATE_W }}>
              <Caption text={c.text} from={c.from + (k === 0 && i === 0 ? 10 : 2)} to={c.to} accent={DB.gold} size={c.text.length > 84 ? 42 : 48} maxWidth={PLATE_W} />
            </div>
          ))}
        </Sequence>
      ))}
    </>
  );
}

export function DemoData() {
  return (
    <span style={{ fontFamily: FONT, fontSize: 15, letterSpacing: '0.08em', color: 'rgba(201,210,227,0.7)', display: 'flex', alignItems: 'center', gap: 9 }}>
      <span style={{ width: 6, height: 6, borderRadius: 3, background: DB.gold }} />Demo data
    </span>
  );
}

/**
 * Over the plate: on the left the eyebrow (what this scene is), on the right one mark per step, the count, and "Demo
 * data". The gold piping runs the plate's width beneath.
 */
export function Masthead({ shots, steps, label }: { shots: TScene[]; steps: TScene[]; label: (current: TScene, n: number) => ReactNode }) {
  const f = useCurrentFrame();
  const origin = shots[0].from;
  const total = shots[shots.length - 1].to - origin;
  const o = p(f, 4, 22) * (1 - p(f, total - 14, total));
  const now = origin + f;
  const current = [...shots].reverse().find((s) => now >= s.from) ?? shots[0];
  const done = steps.filter((s) => now >= s.from).length;
  const swap = p(now - current.from, 0, 10, easeOut);
  return (
    <AbsoluteFill style={{ opacity: o, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: PLATE_X, top: MASTHEAD_Y, height: 26, display: 'flex', alignItems: 'center', gap: 14, fontFamily: FONT, fontSize: 18, fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', color: DB.gold }}>
        <span style={{ width: 40, height: 2, background: DB.gold }} />
        <span style={{ opacity: swap, transform: `translateY(${(1 - swap) * 8}px)`, display: 'flex', gap: 14 }}>{label(current, steps.indexOf(current) + 1)}</span>
      </div>
      <div style={{ position: 'absolute', right: PLATE_X, top: MASTHEAD_Y, height: 26, display: 'flex', alignItems: 'center', gap: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} aria-hidden>
          {steps.map((s, i) => <span key={s.id} style={{ width: i < done ? 20 : 8, height: 5, borderRadius: 1, background: i < done ? DB.gold : 'rgba(201,210,227,0.24)' }} />)}
        </div>
        <span style={{ fontFamily: MONO, fontSize: 15, color: DB.soft, letterSpacing: '0.06em', minWidth: 62, textAlign: 'right' }}>{String(done).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}</span>
        <DemoData />
      </div>
      <div style={{ position: 'absolute', left: PLATE_X, top: PIPING_Y }}><Piping width={PLATE_W} at={0} /></div>
    </AbsoluteFill>
  );
}

/** A number in the eyebrow's mono, then words: "01  Marine dashboard", "Field guide 02  Working a case". */
export const Eyebrow = ({ n, children }: { n?: string; children: ReactNode }) => (
  <>{n && <span style={{ fontFamily: MONO, letterSpacing: '0.08em' }}>{n}</span>}<span>{children}</span></>
);

/**
 * The title card: the mark, then the wordmark (the trailer) or the film's eyebrow and its title in the book serif (a
 * chapter), over the piping. It blurs away as the window rises in.
 */
export function TitleCard({ out, eyebrow, title }: { out: number; eyebrow?: string; title?: string }) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const leave = p(f, out, out + 12, easeInOut);
  const bloom = p(f, 0, 50, easeOut);
  const rise = (at: number) => ({ opacity: p(f, at, at + 16), transform: `translateY(${(1 - p(f, at, at + 20)) * 14}px)` });
  return (
    <AbsoluteFill style={{ opacity: 1 - leave, filter: leave > 0.01 ? `blur(${leave * 8}px)` : undefined }}>
      <AbsoluteFill style={{ background: `radial-gradient(760px 420px at 50% 44%, rgba(222,178,72,${0.10 * bloom}), transparent 70%)` }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ marginTop: -60, transform: `scale(${0.96 + 0.04 * land(f, fps, 0, 20)})` }}><Mark size={title ? 120 : 180} at={1} /></div>
        {eyebrow && <div style={{ marginTop: 40, fontFamily: FONT, fontSize: 21, fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', color: DB.gold, ...rise(8) }}>{eyebrow}</div>}
        {title
          ? <div style={{ marginTop: 18, fontFamily: SERIF, fontSize: 112, fontWeight: 400, letterSpacing: '-0.012em', lineHeight: 1.05, color: '#fff', textAlign: 'center', ...rise(12) }}>{title}</div>
          : <div style={{ marginTop: 46, ...rise(10) }}><Wordmark size={62} spacing={0.36} /></div>}
        <Piping width={title ? 300 : 360} at={18} style={{ marginTop: 34 }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** The end card: the mark, the wordmark and the film's name. Nothing else; it fades to black. */
export function EndCard({ name }: { name: string }) {
  const f = useCurrentFrame();
  const { durationInFrames: d } = useVideoConfig();
  const black = p(f, d - EDIT.fadeOutFrames - 1, d - 1, easeInOut);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ marginTop: -50 }}><Mark size={132} at={6} /></div>
        <div style={{ marginTop: 40, opacity: p(f, 16, 32), transform: `translateY(${(1 - p(f, 16, 36)) * 14}px)` }}><Wordmark size={46} spacing={0.36} /></div>
        <div style={{ marginTop: 22, fontFamily: FONT, fontSize: 22, color: DB.soft, letterSpacing: '0.04em', opacity: p(f, 24, 40) }}>{name}</div>
        <Piping width={300} at={24} style={{ marginTop: 28 }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: '#000', opacity: black }} />
    </AbsoluteFill>
  );
}
