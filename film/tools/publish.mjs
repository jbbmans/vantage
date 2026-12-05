import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webvtt } from '../src/kit/captions.ts';
import { ENCODE, LOUDNESS, withinLoudness } from '../src/kit/standard.ts';
import { FFMPEG, FF_ENV, loudness, probe } from './measure.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
export const DEST = join(REPO, 'public', 'videos', 'films');
export const INDEX = join(REPO, 'src', 'config', 'films.generated.json');
/** What the kit measured on each published file. Kept beside the films, not in the index the browser loads. */
export const MEASURED = join(ROOT, 'measured.json');

/** What a text-only film says, card by card, for someone who cannot see it (WCAG 2.2, 1.2.1). */
export const transcriptOf = (tl) => tl.scenes.flatMap((s) => s.cards.map((c) => c.text.trim())).filter(Boolean);

/** A published file's address carries its content's hash, so a browser never keeps an old copy. */
const address = (file) => `/videos/films/${file}?v=${createHash('sha256').update(readFileSync(join(DEST, file))).digest('hex').slice(0, 10)}`;

export const readIndex = () => (existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : {});
export const writeIndex = (index) => writeFileSync(INDEX, `${JSON.stringify(index, null, 2)}\n`);
export const readMeasured = () => (existsSync(MEASURED) ? JSON.parse(readFileSync(MEASURED, 'utf8')) : {});
export const writeMeasured = (m) => writeFileSync(MEASURED, `${JSON.stringify(m, null, 2)}\n`);

/** Why a rendered file does not meet the kit, or nothing when it does. */
export function problems(tl, file) {
  const out = [];
  const p = probe(file);
  if (p.video?.codec !== ENCODE.video || p.video.width !== ENCODE.width || p.video.height !== ENCODE.height || Math.abs(p.video.fps - ENCODE.fps) > 0.01) out.push(`picture is ${JSON.stringify(p.video)}`);
  if (p.audio?.codec !== ENCODE.audio || p.audio.sampleRate !== ENCODE.sampleRate || p.audio.channels !== 2) out.push(`sound is ${JSON.stringify(p.audio)}`);
  if (Math.abs(p.seconds - tl.seconds) > 0.2) out.push(`runs ${p.seconds.toFixed(2)} s against a timeline of ${tl.seconds.toFixed(2)} s`);
  const m = loudness(file);
  if (!withinLoudness(m)) out.push(`loudness ${m.integrated} LUFS, true peak ${m.truePeak} dBTP (the standard: ${LOUDNESS.integrated} ± ${LOUDNESS.tolerance} LUFS, at most ${LOUDNESS.truePeak} dBTP)`);
  return { problems: out, loudness: { integrated: m.integrated, truePeak: m.truePeak } };
}

/** The caption track, written from the timeline beside the published film. */
export function writeCaptions(tl) {
  mkdirSync(DEST, { recursive: true });
  writeFileSync(join(DEST, `${tl.slot}.vtt`), webvtt(tl));
  return address(`${tl.slot}.vtt`);
}

/**
 * Publish one rendered film: the file (fast-start), its poster and its caption track, each addressed by its content,
 * its entry in the index with the transcript, and the loudness measured on the file itself. A film outside the kit is
 * refused before anything is copied.
 */
export function publishFilm(tl, mp4, jpg) {
  const check = problems(tl, mp4);
  if (check.problems.length) throw new Error(`${tl.id} does not meet the film kit: ${check.problems.join('; ')}`);
  mkdirSync(DEST, { recursive: true });
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp4, '-c', 'copy', '-movflags', '+faststart', join(DEST, `${tl.slot}.mp4`)], { env: FF_ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`faststart ${tl.id}: ${r.stderr}`);
  copyFileSync(jpg, join(DEST, `${tl.slot}.jpg`));
  const index = readIndex();
  index[tl.slot] = {
    src: address(`${tl.slot}.mp4`), poster: address(`${tl.slot}.jpg`), captions: writeCaptions(tl), seconds: Math.round(tl.seconds),
    published: new Date().toISOString().slice(0, 10), textOnly: true, transcript: transcriptOf(tl),
  };
  writeIndex(index);
  writeMeasured({ ...readMeasured(), [tl.slot]: { src: index[tl.slot].src, ...check.loudness } });
}
