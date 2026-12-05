import { AbsoluteFill, Sequence } from 'remotion';
import { Caption } from '../components/Caption';
import { Finish } from '../components/Finish';
import { Mix } from '../components/Mix';
import { EndCard, Eyebrow, Ground, Masthead, TitleCard, Window, Words } from '../kit/look';
import { WIDE } from '../lib/take';
import { film, localCards, type TScene } from '../timeline';
import { DB, FONT, SERIF } from '../theme';

/**
 * The trailer (ADR-0036): the real application in the film kit's plate on the coat's navy, one take per outcome, each
 * marked as demo data. No address, no sign-up: this is an application a command runs, not a site.
 */

const ID = 'trailer';
/** What the end card names under the wordmark. */
export const END_NAME = 'The trailer';

export function Trailer() {
  const tl = film(ID);
  const at = (id: string) => {
    const s = tl.scenes.find((x) => x.id === id);
    if (!s) throw new Error(`No scene ${id} in the trailer`);
    return s;
  };
  const open = at('t-open');
  const title = at('t-title');
  const end = at('t-end');
  const shots = tl.scenes.slice(tl.scenes.indexOf(title) + 1, tl.scenes.indexOf(end));
  const outcomes = shots.filter((s) => s.outcome);

  return (
    <AbsoluteFill style={{ background: DB.deep, fontFamily: FONT }}>
      <Ground />
      <Sequence from={open.from} durationInFrames={open.to - open.from + 10} name="open">
        <Opening scene={open} />
      </Sequence>
      <Sequence from={title.from} durationInFrames={title.to - title.from + 12} name="title">
        <TitleCard out={title.to - title.from - 12} />
      </Sequence>
      <Window film={ID} shots={shots} starts={shots.map(() => WIDE)} lead={16} endFrom={end.from} />
      <Sequence from={shots[0].from} durationInFrames={end.from - shots[0].from} name="masthead">
        <Masthead shots={shots} steps={outcomes} label={(s, n) => (s.outcome ? <Eyebrow n={String(n).padStart(2, '0')}>{s.outcome}</Eyebrow> : <span>Vantage</span>)} />
      </Sequence>
      <Words shots={shots} />
      <Sequence from={end.from} durationInFrames={end.to - end.from} name="end">
        <EndCard name={END_NAME} />
      </Sequence>
      <Finish grain={0} vignette={0.36} />
      <Mix id={ID} />
    </AbsoluteFill>
  );
}

/** The cold open: one line in the book serif, before the mark. */
function Opening({ scene }: { scene: TScene }) {
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
      {localCards(scene).map((c, i) => (
        <div key={i} style={{ position: 'absolute', left: 240, right: 240, top: 430, display: 'flex', justifyContent: 'center' }}>
          <Caption text={c.text} from={c.from + 8} to={c.to} accent={DB.gold} size={76} align="center" maxWidth={1400}
            style={{ fontFamily: SERIF, fontWeight: 400, letterSpacing: '-0.012em', lineHeight: 1.12 }} />
        </div>
      ))}
    </AbsoluteFill>
  );
}
