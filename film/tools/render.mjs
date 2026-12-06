import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENCODE } from '../src/kit/standard.ts';
import { publishFilm } from './publish.mjs';
import { headlessShell } from './toolchain.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
const OUT = join(ROOT, 'out');
const BROWSER = headlessShell();
const DEMO = process.env.VANTAGE_DEMO_URL || 'http://localhost:8798';
const INSTANCE = process.env.VANTAGE_FILM_INSTANCE_URL || 'http://localhost:8799';
/** Films shot on a fresh accounts-mode instance, in the order they must run: setup needs it empty. */
const ON_INSTANCE = ['setup', 'governance', 'first-week'];

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const wanted = args.filter((a) => !a.startsWith('--'));
/** Another of the kit's looks, for comparison only: such a render is a draft and is never published. */
const look = args.find((a) => a.startsWith('--look='))?.slice('--look='.length);
const inputProps = look ? { look } : {};
const log = (...m) => console.log('film:', ...m);


async function demoServer() {
  const up = async () => { try { return (await fetch(`${DEMO}/api/health`)).ok; } catch { return false; } };
  if (await up()) return null;
  if (!existsSync(join(REPO, 'dist', 'index.html'))) {
    log('building the application for the demo');
    const b = spawnSync('npm', ['run', '-s', 'build'], { cwd: REPO, stdio: 'inherit' });
    if (b.status !== 0) throw new Error('npm run build failed');
  }
  log('starting the synthetic demo');
  const child = spawn(process.execPath, ['tests/browser/demo-server.ts'], { cwd: REPO, env: { ...process.env, VANTAGE_DEMO_PORT: new URL(DEMO).port || '8798' }, stdio: 'ignore' });
  for (let i = 0; i < 120; i++) { if (await up()) return child; await new Promise((r) => setTimeout(r, 250)); }
  child.kill();
  throw new Error('the demo server did not start');
}

/** Always a fresh instance: the setup film begins from an empty one. */
async function instanceServer() {
  const up = async () => { try { return (await fetch(`${INSTANCE}/api/health`)).ok; } catch { return false; } };
  if (await up()) throw new Error(`something is already listening on ${INSTANCE}; stop it so the setup film can start from an empty instance`);
  log('starting a fresh film instance');
  const child = spawn(process.execPath, ['film/tools/instance.ts'], { cwd: REPO, env: { ...process.env, VANTAGE_FILM_INSTANCE_PORT: new URL(INSTANCE).port || '8799' }, stdio: 'ignore' });
  for (let i = 0; i < 120; i++) { if (await up()) return child; await new Promise((r) => setTimeout(r, 250)); }
  child.kill();
  throw new Error('the film instance did not start');
}

/** The poster: the trailer's first outcome with its words on screen (the product, not a logo), a chapter's title card. */
function posterFrame(tl) {
  const s = tl.kind === 'trailer' ? tl.scenes.find((x) => x.outcome) : tl.scenes[0];
  return Math.round(s.from + (s.to - s.from) * (tl.kind === 'trailer' ? 0.7 : 0.85));
}


/** Fonts and brand art come from the application, so the films always match it. */
function stagePublic() {
  for (const dir of ['fonts', 'brand']) {
    rmSync(join(ROOT, 'public', dir), { recursive: true, force: true });
    cpSync(join(REPO, 'public', dir), join(ROOT, 'public', dir), { recursive: true });
  }
  // The films' own serif, pinned here so a render does not depend on the fonts of the machine that makes it.
  cpSync(join(ROOT, 'fonts'), join(ROOT, 'public', 'fonts'), { recursive: true });
}

async function main() {
  mkdirSync(OUT, { recursive: true });

  // 1. Timeline: cards timed for reading, on the beat.
  stagePublic();
  const { buildTimelines } = await import('./timeline.mjs');
  const timelines = buildTimelines();
  const ids = Object.keys(timelines).filter((id) => !wanted.length || wanted.includes(id));
  if (!ids.length) throw new Error(`no such film: ${wanted.join(', ')}`);

  // 2. Capture.
  if (!flag('--reuse-shots')) {
    const server = await demoServer();
    const instance = ids.some((id) => ON_INSTANCE.includes(id)) ? await instanceServer() : null;
    try {
      const { FILMS } = await import(`./shots.mjs?${Date.now()}`);
      const { launch, collectTakes } = await import('./capture.mjs');
      const browser = await launch();
      const order = [...ids].sort((a, b) => (ON_INSTANCE.indexOf(a) + 1 || 99) - (ON_INSTANCE.indexOf(b) + 1 || 99));
      for (const id of order) { log(`capturing ${id}`); await FILMS[id](browser); }
      await browser.close();
      collectTakes();
    } finally { server?.kill(); instance?.kill(); }
  }

  if (flag('--capture-only')) { log('captured; stopping as asked'); return; }

  // 3. Score and mix.
  const { score } = await import(`./score.mjs?${Date.now()}`);
  for (const id of ids) { const r = score(id); log(`scored ${id}: ${r.seconds.toFixed(1)}s, ${r.style}`); }

  // 4. Render.
  const { bundle } = await import('@remotion/bundler');
  const { renderMedia, renderStill, selectComposition } = await import('@remotion/renderer');
  log('bundling');
  const serveUrl = await bundle({ entryPoint: join(ROOT, 'src', 'index.ts'), publicDir: join(ROOT, 'public'), onProgress: () => {} });
  const made = [];
  for (const id of ids) {
    const composition = await selectComposition({ serveUrl, id, browserExecutable: BROWSER, inputProps });
    const output = join(OUT, `${id}.mp4`);
    const t0 = Date.now(); let last = -1;
    await renderMedia({
      serveUrl, composition, inputProps, codec: 'h264', outputLocation: output, browserExecutable: BROWSER,
      audioCodec: ENCODE.audio, audioBitrate: ENCODE.audioBitrate, x264Preset: 'slow', pixelFormat: 'yuv420p', colorSpace: 'bt709',
      crf: ENCODE.crf, encodingMaxRate: ENCODE.maxRate, encodingBufferSize: ENCODE.bufferSize,
      concurrency: Number(process.env.FILM_CONCURRENCY || 3),
      onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== last) { last = p; process.stdout.write(`\rfilm: rendering ${id} ${p * 10}%   `); } },
    });
    process.stdout.write('\n');
    const poster = join(OUT, `${id}.jpg`);
    await renderStill({ serveUrl, composition, inputProps, frame: posterFrame(timelines[id]), output: poster, imageFormat: 'jpeg', jpegQuality: 86, browserExecutable: BROWSER });
    log(`rendered ${id} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    made.push(id);
  }

  // 5. Publish: the file, its poster and its captions, each named by its content, once it meets the kit.
  if (flag('--draft') || look) { log(`drafts in ${OUT}; nothing published`); return; }
  for (const id of made) { publishFilm(timelines[id], join(OUT, `${id}.mp4`), join(OUT, `${id}.jpg`)); log(`published ${timelines[id].slot}`); }
}

main().catch((e) => { console.error(e); process.exit(1); });
