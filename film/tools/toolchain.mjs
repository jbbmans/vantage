import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FFMPEG, FF_ENV } from './measure.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(ROOT, '..');
/** The pinned toolchain: what each tool must be for a render to match the published films. */
export const PINNED = JSON.parse(readFileSync(join(ROOT, 'toolchain.json'), 'utf8'));

const playwright = () => createRequire(join(REPO, 'package.json'))('playwright');

/** Playwright's Chromium, for the capture: an explicit path, the machine's shared install, or Playwright's own. */
export function chromium() {
  for (const p of [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, '/opt/pw-browsers/chromium']) if (p && existsSync(p)) return p;
  return playwright().chromium.executablePath();
}

/** Chromium's headless shell, for Remotion: an explicit path, the machine's shared install, or the one beside Playwright's Chromium. */
export function headlessShell() {
  for (const p of [process.env.REMOTION_BROWSER, '/opt/pw-browsers/chromium_headless_shell']) if (p && existsSync(p)) return p;
  return playwright().chromium.executablePath()
    .replace(/chromium-(\d+)/, 'chromium_headless_shell-$1')
    .replace(/chrome-linux64\/chrome$/, 'chrome-headless-shell-linux64/chrome-headless-shell');
}

/** The soundfont the score is played on, found where its package installs it and checked against its pinned hash. */
export function soundfont() {
  const sf = PINNED.soundfont;
  const path = [process.env.FILM_SOUNDFONT, ...sf.paths].find((p) => p && existsSync(p));
  if (!path) throw new Error(`the soundfont ${sf.file} is not installed: apt-get install ${sf.package} (${sf.version})`);
  return path;
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const run = (cmd, args, env) => { const r = spawnSync(cmd, args, { encoding: 'utf8', env }); return r.error ? null : `${r.stdout}${r.stderr}`; };
const version = (pkg) => { try { return JSON.parse(readFileSync(join(ROOT, 'node_modules', pkg, 'package.json'), 'utf8')).version; } catch { return null; } };

/** Every tool a render needs, with what it is and whether it matches the pin. */
export function doctor() {
  const checks = [];
  const add = (tool, found, ok, fix) => checks.push({ tool, found: found ?? 'missing', ok: Boolean(ok), fix });
  const [maj, min] = process.versions.node.split('.').map(Number);
  const [pmaj, pmin] = PINNED.node.split('.').map(Number);
  add('Node.js', process.versions.node, maj > pmaj || (maj === pmaj && min >= pmin), `Node ${PINNED.node} or later`);
  for (const pkg of ['remotion', '@remotion/renderer', '@remotion/bundler']) add(pkg, version(pkg), version(pkg) === PINNED.remotion, 'npm --prefix film ci');
  for (const pkg of ['react', 'react-dom']) add(pkg, version(pkg), version(pkg) === PINNED.react, 'npm --prefix film ci');
  const ff = existsSync(FFMPEG) ? run(FFMPEG, ['-version'], FF_ENV)?.match(/ffmpeg version (\S+)/)?.[1] : null;
  add('FFmpeg (Remotion\'s)', ff, ff === PINNED.ffmpeg, 'npm --prefix film ci');
  const fs = run('fluidsynth', ['--version'])?.match(/runtime version (\S+)/)?.[1];
  add('FluidSynth', fs, fs?.startsWith(`${PINNED.fluidsynth}.`), 'apt-get install fluidsynth');
  let sf = null; try { sf = soundfont(); } catch { /* reported below */ }
  add(`Soundfont ${PINNED.soundfont.file}`, sf, sf && sha256(sf) === PINNED.soundfont.sha256, `apt-get install ${PINNED.soundfont.package}`);
  for (const [tool, path] of [['Chromium (capture)', chromium()], ['Chromium headless shell (render)', headlessShell()]]) {
    const v = existsSync(path) ? run(path, ['--version'])?.trim() : null;
    add(tool, v ? `${v} at ${path}` : null, Boolean(v), 'npx playwright install chromium chromium-headless-shell');
  }
  return checks;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const checks = doctor();
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.tool.padEnd(34)} ${c.found}${c.ok ? '' : `  (${c.fix})`}`);
  if (checks.some((c) => !c.ok)) process.exit(1);
}
