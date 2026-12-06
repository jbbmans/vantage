import { AbsoluteFill, Sequence } from 'remotion';
import { Finish } from '../components/Finish';
import { Mix } from '../components/Mix';
import { Captions, EndCard, Ground, Intro, Tracker, Window } from '../kit/look';
import { film } from '../timeline';
import { FONT } from '../theme';

/**
 * A field guide chapter in the film kit: the opening (the title and what the guide covers), then each step over the
 * application, the camera carried from one take into the next, then the end card.
 */
export function Chapter({ id }: { id: string }) {
  const tl = film(id);
  const [titleScene, ...rest] = tl.scenes;
  const endScene = rest[rest.length - 1];
  const shots = rest.slice(0, -1);
  const guide = `Field guide ${String(tl.n).padStart(2, '0')}`;
  /** The window and the tracker share one entrance and one exit, so "Demo data" is up whenever the application is. */
  const onScreen = { lead: 16, endFrom: endScene.from };

  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <Ground />
      <Sequence from={titleScene.from} durationInFrames={titleScene.to - titleScene.from + 16} name="intro">
        <Intro out={titleScene.to - titleScene.from - 14} eyebrow={guide} title={tl.title} steps={shots.map((s) => s.step ?? s.id)} />
      </Sequence>
      <Window film={id} shots={shots} {...onScreen} carry />
      <Tracker shots={shots} steps={shots} {...onScreen} label={() => <><span>{guide}</span><span style={{ opacity: 0.75 }}>{tl.title}</span></>} />
      <Sequence from={shots[0].from} durationInFrames={endScene.from - shots[0].from + 6} name="captions">
        <Captions shots={shots} steps={shots} step={(s) => s.step} />
      </Sequence>
      <Sequence from={endScene.from} durationInFrames={endScene.to - endScene.from} name="end">
        <EndCard name={`${guide} · ${tl.title}`} />
      </Sequence>
      <Finish grain={0} vignette={0.3} />
      <Mix id={id} />
    </AbsoluteFill>
  );
}
