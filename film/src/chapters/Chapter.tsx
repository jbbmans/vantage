import { AbsoluteFill, Sequence } from 'remotion';
import { Finish } from '../components/Finish';
import { Mix } from '../components/Mix';
import { EndCard, Ground, Masthead, TitleCard, Window, Words } from '../kit/look';
import { endCamera, takeOf, WIDE, type Cam } from '../lib/take';
import { film } from '../timeline';
import { DB, FONT } from '../theme';

/**
 * A field guide chapter in the film kit: the title card, then each scene's cards over the application in one plate, the
 * camera carried from one take into the next, then the end card.
 */
export function Chapter({ id }: { id: string }) {
  const tl = film(id);
  const [titleScene, ...rest] = tl.scenes;
  const endScene = rest[rest.length - 1];
  const shots = rest.slice(0, -1);
  const starts: Cam[] = [];
  let cam: Cam = WIDE;
  for (const s of shots) { starts.push(cam); cam = endCamera(takeOf(`${id}/${s.id}`), cam); }
  const guide = `Field guide ${String(tl.n).padStart(2, '0')}`;

  return (
    <AbsoluteFill style={{ background: DB.deep, fontFamily: FONT }}>
      <Ground />
      <Window film={id} shots={shots} starts={starts} lead={18} endFrom={endScene.from} />
      <Sequence from={shots[0].from} durationInFrames={endScene.from - shots[0].from} name="masthead">
        <Masthead shots={shots} steps={shots} label={() => <><span>{guide}</span><span style={{ color: DB.soft }}>{tl.title}</span></>} />
      </Sequence>
      <Words shots={shots} />
      <Sequence from={titleScene.from} durationInFrames={titleScene.to - titleScene.from + 10} name="title">
        <TitleCard out={titleScene.to - titleScene.from - 12} eyebrow={guide} title={tl.title} />
      </Sequence>
      <Sequence from={endScene.from} durationInFrames={endScene.to - endScene.from} name="end">
        <EndCard name={`${guide} · ${tl.title}`} />
      </Sequence>
      <Finish grain={0} vignette={0.36} />
      <Mix id={id} />
    </AbsoluteFill>
  );
}
