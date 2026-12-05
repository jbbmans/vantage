import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Remotion's own FFmpeg: the one that encodes the films also measures them, so the numbers do not depend on the host. */
export const FF_DIR = join(ROOT, 'node_modules', '@remotion', 'compositor-linux-x64-gnu');
export const FFMPEG = join(FF_DIR, 'ffmpeg');
export const FFPROBE = join(FF_DIR, 'ffprobe');
export const FF_ENV = { ...process.env, LD_LIBRARY_PATH: FF_DIR };

/** Integrated loudness (LUFS), true peak (dBTP) and loudness range (LU) of a file's audio, by EBU R 128 (loudnorm). */
export function loudness(file) {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { env: FF_ENV, encoding: 'utf8', maxBuffer: 1 << 24 });
  const m = r.stderr.match(/\{[\s\S]*\}/);
  if (r.status !== 0 || !m) throw new Error(`measuring ${file}: ${r.stderr.slice(-400)}`);
  const j = JSON.parse(m[0]);
  return { integrated: Number(j.input_i), truePeak: Number(j.input_tp), range: Number(j.input_lra) };
}

/** The streams a published film must have, as FFprobe reads them. */
export function probe(file) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels', '-of', 'json', file], { env: FF_ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`probing ${file}: ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  const video = j.streams.find((s) => s.codec_type === 'video');
  const audio = j.streams.find((s) => s.codec_type === 'audio');
  const [num, den] = (video?.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    seconds: Number(j.format.duration),
    video: video ? { codec: video.codec_name, width: video.width, height: video.height, fps: num / den } : null,
    audio: audio ? { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels } : null,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) console.log(f, JSON.stringify(loudness(f)), JSON.stringify(probe(f)));
}
