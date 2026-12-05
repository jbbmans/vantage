import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { LOUDNESS } from '../src/kit/standard.ts';
import { FFMPEG, FF_ENV as ENV } from './measure.mjs';
import { compose, performStems, sections, SR } from './orchestra.mjs';

/**
 * Each film's sound: the orchestra (tools/orchestra.mjs), the edit's own quiet sounds (air at a cut, the weight under
 * the trailer's title), and the interface's clicks and keystrokes read from the takes, mixed in one hall and
 * normalised to the film kit's loudness standard.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TL = JSON.parse(readFileSync(join(ROOT, 'src', 'generated', 'timelines.json'), 'utf8'));
const TAKES = existsSync(join(ROOT, 'src', 'generated', 'takes.json')) ? JSON.parse(readFileSync(join(ROOT, 'src', 'generated', 'takes.json'), 'utf8')) : {};

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const pan2 = (pan) => { const th = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4; return [Math.cos(th), Math.sin(th)]; };

class Bus {
  constructor(seconds) { this.n = Math.ceil(seconds * SR); this.L = new Float32Array(this.n); this.R = new Float32Array(this.n); }
  /** Add a mono signal at time t (seconds), panned. */
  mono(t, sig, gain = 1, pan = 0) {
    const [gl, gr] = pan2(pan); const o = Math.round(t * SR);
    for (let i = 0; i < sig.length; i++) { const k = o + i; if (k < 0 || k >= this.n) continue; this.L[k] += sig[i] * gain * gl; this.R[k] += sig[i] * gain * gr; }
  }
  stereo(t, L, R, gain = 1) {
    const o = Math.round(t * SR);
    for (let i = 0; i < L.length; i++) { const k = o + i; if (k < 0 || k >= this.n) continue; this.L[k] += L[i] * gain; this.R[k] += R[i] * gain; }
  }
}


function biquad(x, type, fc, q = 0.707, gainDb = 0) {
  let b0, b1, b2, a1, a2;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const set = (f) => {
    const w = (2 * Math.PI * clamp(f, 10, SR * 0.45)) / SR; const cs = Math.cos(w); const sn = Math.sin(w); const al = sn / (2 * q);
    let c0, c1, c2, d0, d1, d2;
    if (type === 'lp') { c0 = (1 - cs) / 2; c1 = 1 - cs; c2 = c0; d0 = 1 + al; d1 = -2 * cs; d2 = 1 - al; }
    else if (type === 'hp') { c0 = (1 + cs) / 2; c1 = -(1 + cs); c2 = c0; d0 = 1 + al; d1 = -2 * cs; d2 = 1 - al; }
    else if (type === 'bp') { c0 = al; c1 = 0; c2 = -al; d0 = 1 + al; d1 = -2 * cs; d2 = 1 - al; }
    else { const A = 10 ** (gainDb / 40); c0 = 1 + al * A; c1 = -2 * cs; c2 = 1 - al * A; d0 = 1 + al / A; d1 = -2 * cs; d2 = 1 - al / A; }
    b0 = c0 / d0; b1 = c1 / d0; b2 = c2 / d0; a1 = d1 / d0; a2 = d2 / d0;
  };
  const dyn = typeof fc === 'function';
  set(dyn ? fc(0) : fc);
  for (let i = 0; i < x.length; i++) {
    if (dyn && (i & 31) === 0) set(fc(i));
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

function reverb(bus, { room = 0.86, damp = 0.32, pre = 0.02, width = 1 } = {}) {
  const k = SR / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((x) => Math.round(x * k));
  const alls = [556, 441, 341, 225].map((x) => Math.round(x * k));
  const out = new Bus(bus.n / SR);
  const run = (inp, spread, outArr) => {
    const cb = combs.map((len) => ({ buf: new Float32Array(len + spread), i: 0, store: 0 }));
    const ab = alls.map((len) => ({ buf: new Float32Array(len + spread), i: 0 }));
    const pd = Math.round(pre * SR);
    for (let n = 0; n < inp.length; n++) {
      const x = (n >= pd ? inp[n - pd] : 0) * 0.015;
      let s = 0;
      for (const c of cb) {
        const y = c.buf[c.i]; c.store = y * (1 - damp) + c.store * damp; c.buf[c.i] = x + c.store * room; c.i = (c.i + 1) % c.buf.length; s += y;
      }
      for (const a of ab) { const b = a.buf[a.i]; const y = -s + b; a.buf[a.i] = s + b * 0.5; a.i = (a.i + 1) % a.buf.length; s = y; }
      outArr[n] = s;
    }
  };
  run(bus.L, 0, out.L); run(bus.R, 23, out.R);
  if (width < 1) for (let n = 0; n < out.n; n++) { const m = (out.L[n] + out.R[n]) / 2; out.L[n] = m + (out.L[n] - m) * width; out.R[n] = m + (out.R[n] - m) * width; }
  return out;
}









/** The hit: a sub that drops away, a dark burst, and air. */
function impact(bus, t, { amp = 0.8, size = 1 } = {}) {
  const n = Math.ceil(4.5 * SR); const s = new Float32Array(n); const r = rng(Math.round(t * 997));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const tt = i / SR; const f = 28 + 62 * Math.exp(-tt / 0.35);
    ph += f / SR;
    s[i] = Math.tanh(2.2 * Math.sin(2 * Math.PI * ph)) * Math.exp(-tt / (1.1 * size)) * 0.5 + Math.sin(2 * Math.PI * 118 * tt * (1 - tt * 0.1)) * Math.exp(-tt / 0.35) * 0.35;
  }
  const noise = new Float32Array(Math.ceil(1.6 * SR));
  for (let i = 0; i < noise.length; i++) noise[i] = (r() * 2 - 1) * Math.exp(-(i / SR) / 0.22);
  biquad(noise, 'lp', (i) => 9000 * Math.exp(-i / SR / 0.3) + 500, 0.7);
  bus.mono(t, s, amp);
  bus.mono(t, noise, amp * 0.5, -0.25); bus.mono(t + 0.011, noise, amp * 0.5, 0.25);
}


/** Air moving past: filtered noise, swept, panned across. */
function whoosh(bus, t, { dur = 0.8, amp = 0.16, from = -0.7, to = 0.7, lo = 350, hi = 2600 } = {}) {
  const n = Math.ceil(dur * SR); const s = new Float32Array(n); const r = rng(Math.round(t * 173));
  for (let i = 0; i < n; i++) { const k = i / n; s[i] = (r() * 2 - 1) * Math.sin(Math.PI * k) ** 2; }
  biquad(s, 'bp', (i) => { const k = i / n; return lo + (hi - lo) * Math.sin(Math.PI * k); }, 1.2);
  const [a, b] = [from, to];
  const L = new Float32Array(n); const R = new Float32Array(n);
  for (let i = 0; i < n; i++) { const [gl, gr] = pan2(a + (b - a) * (i / n)); L[i] = s[i] * gl; R[i] = s[i] * gr; }
  bus.stereo(t, L, R, amp);
}

function tick(bus, t, { amp = 0.12, pitch = 2300, pan = 0 } = {}) {
  const n = Math.ceil(0.05 * SR); const s = new Float32Array(n); const r = rng(Math.round(t * 5003));
  for (let i = 0; i < n; i++) { const tt = i / SR; s[i] = Math.sin(2 * Math.PI * pitch * tt * (1 - tt * 4)) * Math.exp(-tt / 0.009) + (i < 70 ? (r() * 2 - 1) * 0.5 * (1 - i / 70) : 0); }
  biquad(s, 'hp', 400);
  bus.mono(t, s, amp, pan);
}
function thock(bus, t, { amp = 0.2 } = {}) {
  const n = Math.ceil(0.09 * SR); const s = new Float32Array(n); const r = rng(Math.round(t * 7001));
  for (let i = 0; i < n; i++) { const tt = i / SR; s[i] = Math.sin(2 * Math.PI * 190 * tt) * Math.exp(-tt / 0.03) + (r() * 2 - 1) * 0.35 * Math.exp(-tt / 0.004); }
  biquad(s, 'lp', 2600);
  bus.mono(t, s, amp);
}
function keystroke(bus, t, seed, { amp = 0.045 } = {}) {
  const r = rng(seed); const n = Math.ceil(0.03 * SR); const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = (r() * 2 - 1) * Math.exp(-(i / SR) / 0.004);
  biquad(s, 'bp', 2400 + r() * 1800, 1.5);
  bus.mono(t, s, amp * (0.7 + r() * 0.6), (r() - 0.5) * 0.3);
}







/** The interface's own sounds, read from a take's event log. */
function takeSounds(bus, key, t0, { amp = 1 } = {}) {
  const tk = TAKES[key];
  if (!tk) return;
  let n = 0;
  for (const e of tk.events) {
    const t = t0 + e.t;
    if (e.type === 'click') tick(bus, t, { amp: 0.11 * amp, pan: (e.x / 1440 - 0.5) * 0.6 });
    else if (e.type === 'key') thock(bus, t, { amp: 0.2 * amp });
    else if (e.type === 'char') keystroke(bus, t, ++n * 97 + Math.round(t0 * 10), { amp: 0.04 * amp });
    else if (e.type === 'cut') whoosh(bus, t - 0.12, { dur: 0.5, amp: 0.05 * amp, lo: 600, hi: 2200 });
  }
}

function writeWav(path, L, R) {
  const n = L.length; const buf = Buffer.alloc(44 + n * 8);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 8, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(3, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 8, 28); buf.writeUInt16LE(8, 32); buf.writeUInt16LE(32, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 8, 40);
  for (let i = 0; i < n; i++) { buf.writeFloatLE(L[i], 44 + i * 8); buf.writeFloatLE(R[i], 48 + i * 8); }
  writeFileSync(path, buf);
}

function loudnorm(input, output, target) {
  const tp = LOUDNESS.mixPeak; const lra = LOUDNESS.range;
  const pass1 = spawnSync(FFMPEG, ['-hide_banner', '-i', input, '-af', `loudnorm=I=${target}:TP=${tp}:LRA=${lra}:print_format=json`, '-f', 'null', '-'], { env: ENV, encoding: 'utf8' });
  const m = pass1.stderr.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`loudnorm measure: ${pass1.stderr.slice(-400)}`);
  const j = JSON.parse(m[0]);
  const af = `loudnorm=I=${target}:TP=${tp}:LRA=${lra}:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`;
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-af', af, '-ar', String(SR), '-c:a', 'pcm_s24le', output], { env: ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`loudnorm: ${r.stderr}`);
  return { measured: Number(j.input_i) };
}


/** How loud each stem sits in the mix, and how much of it goes to the hall. */
const STEMS = { strings: { gain: 1.3, hall: 0.34 }, brass: { gain: 0.72, hall: 0.42 }, drums: { gain: 0.9, hall: 0.3 }, keys: { gain: 1.7, hall: 0.38 } };

export function score(id) {
  const tl = TL[id];
  const T = tl.seconds + 3;
  const stems = performStems(tl, compose(tl), join(ROOT, '.work'));
  const fx = new Bus(T); const ui = new Bus(T);
  const secs = sections(tl);
  for (const [i, s] of secs.entries()) if (i > 0 && !['outro', 'hit'].includes(s.level)) whoosh(fx, s.start - 0.3, { dur: 0.55, amp: 0.025, lo: 700, hi: 2800 });
  const hit = secs.find((s) => s.level === 'hit');
  if (hit) impact(fx, hit.start, { amp: 0.4, size: 1.1 });
  for (const s of tl.scenes) takeSounds(ui, `${id}/${s.id}`, s.start);

  const dry = new Bus(T); const send = new Bus(T);
  for (const [name, { gain, hall }] of Object.entries(STEMS)) {
    const st = stems[name];
    if (!st) continue;
    const n = Math.min(st.L.length, dry.n);
    for (let i = 0; i < n; i++) { dry.L[i] += st.L[i] * gain; dry.R[i] += st.R[i] * gain; send.L[i] += st.L[i] * gain * hall; send.R[i] += st.R[i] * gain * hall; }
  }
  for (let i = 0; i < send.n; i++) { send.L[i] += fx.L[i] * 0.4 + ui.L[i] * 0.15; send.R[i] += fx.R[i] * 0.4 + ui.R[i] * 0.15; }
  const hall = reverb(send, { room: 0.84, damp: 0.38, pre: 0.025 });
  const mix = new Bus(T);
  const n = Math.round(tl.seconds * SR);
  const fadeIn = Math.round(0.02 * SR); const fadeOutFrom = Math.round((tl.seconds - 0.8) * SR);
  for (let i = 0; i < mix.n; i++) {
    const g = Math.min(1, i / fadeIn) * (i > fadeOutFrom ? Math.max(0, 1 - (i - fadeOutFrom) / (0.8 * SR)) : 1);
    const l = dry.L[i] + fx.L[i] + ui.L[i] * 0.8 + hall.L[i] * 4;
    const r = dry.R[i] + fx.R[i] + ui.R[i] * 0.8 + hall.R[i] * 4;
    mix.L[i] = Math.tanh(l * g * 1.1) / 1.1; mix.R[i] = Math.tanh(r * g * 1.1) / 1.1;
  }
  mkdirSync(join(ROOT, '.work'), { recursive: true });
  mkdirSync(join(ROOT, 'public', 'mix'), { recursive: true });
  const raw = join(ROOT, '.work', `mix-${id}.wav`);
  writeWav(raw, mix.L.subarray(0, n), mix.R.subarray(0, n));
  const out = join(ROOT, 'public', 'mix', `${id}.wav`);
  const { measured } = loudnorm(raw, out, LOUDNESS.integrated);
  const mediaPath = join(ROOT, 'src', 'generated', 'media.json');
  const media = existsSync(mediaPath) ? JSON.parse(readFileSync(mediaPath, 'utf8')) : { mixes: {} };
  media.mixes[id] = { file: `mix/${id}.wav` };
  writeFileSync(mediaPath, JSON.stringify(media, null, 1));
  const m = tl.music;
  return { id, seconds: tl.seconds, measured, style: `${['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][m.tonic % 12]} ${m.mode}, ${m.bpm} bpm, ${m.texture}, ${m.lead}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const want = process.argv.slice(2);
  for (const id of Object.keys(TL)) {
    if (want.length && !want.includes(id)) continue;
    const t0 = Date.now();
    const r = score(id);
    console.log(`score: ${id.padEnd(18)} ${r.seconds.toFixed(1)}s  ${r.style}  in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}
