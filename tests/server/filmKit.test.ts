import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FILMS } from '../../film/src/script.ts';
import { CAPTION, balance, captionCues, webvtt, wrap, type CaptionFilm } from '../../film/src/kit/captions.ts';
import { VIDEOS } from '../../src/config/videos.ts';
import { earlierNames } from '../../src/config/filmNotes.ts';
import { EDIT, ENCODE, LOUDNESS, readingSeconds, withinLoudness } from '../../film/src/kit/standard.ts';

/**
 * The film kit (ADR-0060): one standard for loudness, encode and reading time, one look whose end card carries the mark,
 * the wordmark and the film's name only, a caption track written from every timeline, and a pinned toolchain.
 */

interface Published { src: string; poster: string; captions?: string; seconds: number; published: string; textOnly?: boolean; transcript?: string[] }
type Timeline = CaptionFilm & { id: string; slot: string; kind: string; frames: number; fps: number; scenes: (CaptionFilm['scenes'][number] & { id: string })[] };

const films = JSON.parse(readFileSync('src/config/films.generated.json', 'utf8')) as Record<string, Published>;
const timelines = JSON.parse(readFileSync('film/src/generated/timelines.json', 'utf8')) as Record<string, Timeline>;
const measured = JSON.parse(readFileSync('film/measured.json', 'utf8')) as Record<string, { src: string; integrated: number; truePeak: number }>;
const bySlot = (slot: string) => Object.values(timelines).find((t) => t.slot === slot);
const onDisk = (address: string) => join('public', address.split('?')[0]);
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10);
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the loudness standard: -16 LUFS within 1 LU, and a true peak no higher than -1 dBTP', () => {
  assert.equal(LOUDNESS.integrated, -16);
  assert.ok(withinLoudness({ integrated: -16.02, truePeak: -2.09 }));
  assert.ok(withinLoudness({ integrated: -15.1, truePeak: -1.0 }));
  assert.ok(!withinLoudness({ integrated: -14.07, truePeak: -1.31 }), 'the trailer as it was, 2 LU too loud');
  assert.ok(!withinLoudness({ integrated: -16, truePeak: -0.6 }), 'a peak above the ceiling');
  assert.ok(!withinLoudness({ integrated: Number.NaN, truePeak: -3 }), 'an unmeasured film is not within it');
  assert.ok(LOUDNESS.mixPeak < LOUDNESS.truePeak, 'the mix leaves room for the encoder under the ceiling');
});

test('one encode and one reading rule for every film', () => {
  assert.deepEqual([ENCODE.width, ENCODE.height, ENCODE.fps, ENCODE.video, ENCODE.audio, ENCODE.sampleRate], [1920, 1080, 30, 'h264', 'aac', 48000]);
  assert.equal(readingSeconds(''), 0);
  assert.equal(readingSeconds('Claim a case.'), EDIT.readBase + 3 * EDIT.readPerWord);
  for (const t of Object.values(timelines)) {
    assert.equal(t.fps, ENCODE.fps, `${t.id} runs at the kit's frame rate`);
    for (const s of t.scenes) for (const c of s.cards) {
      if (c.text.trim()) assert.ok(c.end - c.start >= Math.min(readingSeconds(c.text), EDIT.minCard) - 0.01, `${t.id}: "${c.text}" stays up long enough to read`);
    }
  }
});

test('the timelines on disk are the ones the script makes', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "const { timelines } = await import('./film/tools/timeline.mjs'); process.stdout.write(JSON.stringify(timelines()));"], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), timelines);
  assert.deepEqual(Object.keys(timelines).sort(), FILMS.map((f) => f.id).sort());
});

test('captions: lines of at most 42 characters, two to a cue, in order, inside the film, with the music named', () => {
  assert.deepEqual(wrap('Claim a case from the queue and follow the procedure step by step.'), ['Claim a case from the queue and follow the', 'procedure step by step.']);
  assert.equal(balance('Claim a case from the queue and follow the procedure step by step.').length, 2);
  for (const t of Object.values(timelines)) {
    const cues = captionCues(t);
    assert.ok(cues.length > 0, `${t.id} has cues`);
    let last = 0;
    for (const c of cues) {
      assert.ok(c.start >= last - 1e-6 && c.end > c.start && c.end <= t.seconds + 1e-6, `${t.id}: a cue at ${c.start}s is in order and inside the film`);
      assert.ok(c.lines.length >= 1 && c.lines.length <= CAPTION.lines, `${t.id}: ${c.lines.join(' / ')}`);
      for (const line of c.lines) assert.ok(line.length <= CAPTION.lineChars, `${t.id}: "${line}" fits a caption line`);
      last = c.end;
    }
    assert.deepEqual(cues.at(-1)?.lines, ['[Music ends]'], `${t.id} closes on the music ending`);
    const written = cues.flatMap((c) => c.lines).filter((l) => !l.startsWith('[')).join(' ');
    assert.equal(written, t.scenes.flatMap((s) => s.cards.map((c) => c.text.trim())).filter(Boolean).join(' ').replace(/\s+/g, ' '), `${t.id}'s captions carry every word it writes, in order`);
  }
  assert.match(webvtt({ seconds: 3, scenes: [{ start: 0, end: 3, cards: [{ text: 'A <b> & c', start: 0, end: 3 }] }] }), /^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:03\.000\nA &lt;b&gt; &amp; c\n/);
});

test('every published film has a caption track written from its timeline, named by its content', () => {
  const published = Object.keys(films);
  assert.equal(published.length, 14);
  for (const slot of published) {
    const f = films[slot];
    const t = bySlot(slot);
    assert.ok(t, `${slot} has a timeline`);
    assert.ok(f.captions, `${slot} lists its captions`);
    const file = onDisk(f.captions);
    assert.ok(file.endsWith(`${slot}.vtt`) && existsSync(file), `${file} is on disk`);
    assert.equal(f.captions.split('?v=')[1], sha(file), `${f.captions} names the file's content`);
    assert.equal(readFileSync(file, 'utf8'), webvtt(t), `${slot}'s captions are what its timeline writes`);
  }
  const tracks = readdirSync(join('public', 'videos', 'films')).filter((n) => n.endsWith('.vtt')).map((n) => n.slice(0, -4)).sort();
  assert.deepEqual(tracks, [...published].sort(), 'no caption track without a film');
});

test('every published film has its loudness measured on the file it serves, within the standard', () => {
  assert.deepEqual(Object.keys(measured).sort(), Object.keys(films).sort());
  for (const [slot, f] of Object.entries(films)) {
    const m = measured[slot];
    assert.equal(m.src, f.src, `${slot} was measured on the file it serves`);
    assert.ok(withinLoudness(m), `${slot}: ${m.integrated} LUFS, ${m.truePeak} dBTP`);
  }
  assert.ok(!('loudness' in films.trailer), 'the measurement stays out of the index the browser loads');
});

test('a film that uses a name the screens have since changed says so, and its title uses the name they have now', () => {
  const studio = VIDEOS.find((v) => v.id === 'report-studio')!;
  assert.doesNotMatch(`${studio.title} ${studio.description}`, /package|Report Studio/i);
  for (const v of VIDEOS) {
    const said = (v.transcript ?? []).join(' ');
    const names = earlierNames(v).join('; ');
    const older = v.published! < '2026-12-18';
    assert.equal(/a case is now a document/.test(names), older && /\bcases?\b/i.test(said), `${v.id}: case`);
    assert.equal(/Report Studio is now Write a JEPES or FITREP report/.test(names), older && /Report Studio/.test(said), `${v.id}: Report Studio`);
  }
  assert.equal(earlierNames(studio).length, 1);
  assert.deepEqual(earlierNames({ ...studio, published: '2026-12-18' }), [], 'a film recorded again carries no note');
});

test('the end card carries the mark, the wordmark and the film name, and nothing else', () => {
  const look = code('film/src/kit/look.tsx');
  const end = look.slice(look.indexOf('export function EndCard'));
  const body = end.slice(0, end.indexOf('\n}\n'));
  assert.match(body, /<Mark /);
  assert.match(body, /<Wordmark /);
  assert.match(body, /\{name\}/);
  const words = [...body.matchAll(/>([^<>{}]+)</g)].map((m) => m[1].trim()).filter(Boolean);
  assert.deepEqual(words, [], 'no words of its own: no fine print, no address');
  assert.match(code('film/src/trailer/Trailer.tsx'), /<EndCard name=\{END_NAME\} \/>/);
  assert.match(code('film/src/chapters/Chapter.tsx'), /<EndCard name=\{`\$\{guide\} · \$\{tl\.title\}`\} \/>/);
  for (const file of ['film/src/trailer/Trailer.tsx', 'film/src/chapters/Chapter.tsx']) {
    assert.doesNotMatch(code(file), /FINE_PRINT|function (Backdrop|Plate|Masthead|EndCard|TitleCard)\b/, `${file} uses the kit's look, not one of its own`);
  }
});

test('every chapter is a tutorial: it opens on the steps it covers, and each scene names its step', () => {
  for (const film of FILMS.filter((f) => f.kind === 'chapter')) {
    const [open, ...rest] = film.scenes;
    const steps = rest.slice(0, -1);
    assert.ok(steps.length >= 3 && steps.length <= 6, `${film.id}: three to six steps`);
    for (const s of steps) assert.ok(s.step && s.step.length <= 34 && !/[.:]$/.test(s.step), `${film.id} ${s.id}: a short step name`);
    assert.equal(new Set(steps.map((s) => s.step)).size, steps.length, `${film.id}: no step named twice`);
    assert.deepEqual(open.cards, [`In this guide: ${steps.map((s) => `${s.step}.`).join(' ')}`], `${film.id}: the opening lists the steps in order`);
  }
  const chapter = code('film/src/chapters/Chapter.tsx');
  assert.match(chapter, /<Intro /);
  assert.match(chapter, /<Captions /);
  assert.match(code('film/src/kit/look.tsx'), /Demo data/);
});

test('the film toolchain is pinned: exact versions, and the soundfont by its checksum', () => {
  const pins = JSON.parse(readFileSync('film/toolchain.json', 'utf8')) as Record<string, unknown> & { soundfont: { sha256: string; licence: string } };
  const pkg = JSON.parse(readFileSync('film/package.json', 'utf8')) as { dependencies: Record<string, string> };
  const lock = JSON.parse(readFileSync('film/package-lock.json', 'utf8')) as { packages: Record<string, { version: string }> };
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name} is pinned to an exact version`);
    assert.equal(lock.packages[`node_modules/${name}`]?.version, version, `${name} is locked at ${version}`);
  }
  assert.equal(pkg.dependencies.remotion, pins.remotion);
  assert.equal(pkg.dependencies.react, pins.react);
  assert.match(pins.soundfont.sha256, /^[0-9a-f]{64}$/);
  assert.match(pins.soundfont.licence, /^MIT/);
  assert.ok(existsSync('film/MUSIC.md'), 'the music and its licences are written down');
  assert.ok(existsSync('film/fonts/OFL-CharisSIL.txt'), 'the serif ships with its licence');
});
