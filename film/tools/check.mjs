import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webvtt } from '../src/kit/captions.ts';
import { DEST, problems, readIndex, readMeasured, transcriptOf, writeCaptions, writeIndex, writeMeasured } from './publish.mjs';
import { timelines } from './timeline.mjs';

/**
 * The film kit's check on every published film: the picture and sound it was encoded to, its length against its
 * timeline, the loudness standard measured on the file, a caption track equal to what its timeline writes, and its
 * transcript. `--write` also writes each caption track from its timeline and records the measurements in
 * measured.json, for films published before the kit; it never changes a film.
 */
const write = process.argv.includes('--write');
const index = readIndex();
const measured = readMeasured();
const tls = Object.values(timelines());
let failed = 0;

for (const [slot, entry] of Object.entries(index)) {
  const tl = tls.find((t) => t.slot === slot);
  const say = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${slot.padEnd(18)} ${what}`); };
  if (!tl) { say(false, 'has no timeline in film/src/script.ts'); continue; }
  const file = join(DEST, `${slot}.mp4`);
  const check = problems(tl, file);
  say(!check.problems.length, check.problems.join('; ') || `${check.loudness.integrated} LUFS, ${check.loudness.truePeak} dBTP`);
  if (write) { entry.captions = writeCaptions(tl); measured[slot] = { src: entry.src, ...check.loudness }; }
  const m = measured[slot];
  say(m?.src === entry.src && m.integrated === check.loudness.integrated && m.truePeak === check.loudness.truePeak, 'measurement recorded for this file');
  const vtt = join(DEST, `${slot}.vtt`);
  say(existsSync(vtt) && readFileSync(vtt, 'utf8') === webvtt(tl) && Boolean(entry.captions), 'captions written from its timeline');
  say(JSON.stringify(entry.transcript) === JSON.stringify(transcriptOf(tl)), 'transcript is its cards');
}
if (write) { writeIndex(index); writeMeasured(Object.fromEntries(Object.keys(index).filter((k) => measured[k]).map((k) => [k, measured[k]]))); }
if (failed) { console.error(`${failed} check${failed === 1 ? '' : 's'} failed`); process.exit(1); }
