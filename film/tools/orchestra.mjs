import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeMidi } from './midi.mjs';
import { soundfont } from './toolchain.mjs';

/**
 * The score, written for a small orchestra and played on recorded instruments: the VSCO 2 string sections, French
 * horns, brass, timpani, concert percussion, the Splendid Grand piano, celesta, harp and glockenspiel, all from the
 * pinned MuseScore General soundfont (film/MUSIC.md). Each film's key, tempo, progression, texture and lead come from
 * its `music` entry in src/script.ts; the arrangement follows its timeline, scene by scene.
 */

export const SR = 48000;

// Harmony.

export const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

/** A chord on a scale degree: root, third, fifth and seventh as semitones above the tonic. */
export function chordOf(music, degree) {
  const sc = SCALES[music.mode];
  const at = (k) => { const i = degree - 1 + k; return sc[i % 7] + 12 * Math.floor(i / 7); };
  const tones = [at(0), at(2), at(4), at(6)];
  // In a minor key the fifth chord borrows the leading tone, so it pulls home.
  if (music.mode === 'minor' && degree === 5) tones[1] += 1;
  return tones;
}

const pc = (n) => ((n % 12) + 12) % 12;
/** The nearest pitch at or above `lo` whose pitch class is `cls`. */
const above = (cls, lo) => lo + pc(cls - lo);

/** What each scene contributes: how much of the orchestra plays under it. */
export function sections(tl) {
  const scenes = tl.scenes;
  const hitIndex = tl.kind === 'chapter' ? 0 : scenes.findIndex((s) => s.cue === 'hit');
  return scenes.map((s, i) => {
    let level;
    if (i === scenes.length - 1) level = 'outro';
    else if (tl.kind === 'chapter') level = i === 0 ? 'intro' : s.cue === 'drop' ? 'break' : i === 1 ? 'low' : 'full';
    else if (i < hitIndex) level = 'dark';
    else if (i === hitIndex) level = 'hit';
    else level = s.cue === 'drop' ? 'break' : 'full';
    return { ...s, level };
  });
}

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// The orchestra: each part is one channel of one stem, with its instrument in the soundfont (bank, program).

const P = {
  vln1: { stem: 'strings', bank: 20, program: 48, pan: -0.5, volume: 104 },
  vln1Slow: { stem: 'strings', bank: 20, program: 49, pan: -0.45, volume: 100 },
  vln2: { stem: 'strings', bank: 25, program: 48, pan: -0.22, volume: 98 },
  vla: { stem: 'strings', bank: 30, program: 48, pan: 0.12, volume: 98 },
  vlaSlow: { stem: 'strings', bank: 30, program: 49, pan: 0.12, volume: 96 },
  vc: { stem: 'strings', bank: 40, program: 48, pan: 0.32, volume: 104 },
  vcSlow: { stem: 'strings', bank: 40, program: 49, pan: 0.32, volume: 104 },
  cb: { stem: 'strings', bank: 50, program: 49, pan: 0.45, volume: 104 },
  pizz: { stem: 'strings', bank: 0, program: 45, pan: 0.05, volume: 100 },
  horns: { stem: 'brass', bank: 0, program: 60, pan: -0.28, volume: 100 },
  tpt: { stem: 'brass', bank: 0, program: 56, pan: 0.18, volume: 92 },
  tbn: { stem: 'brass', bank: 0, program: 57, pan: 0.32, volume: 96 },
  tuba: { stem: 'brass', bank: 0, program: 58, pan: 0.42, volume: 100 },
  timp: { stem: 'drums', bank: 0, program: 47, pan: 0, volume: 110 },
  kit: { stem: 'drums', channel: 9, program: 48, pan: 0.05, volume: 104 },
  piano: { stem: 'keys', bank: 0, program: 0, pan: 0, volume: 100 },
  celesta: { stem: 'keys', bank: 0, program: 8, pan: 0.25, volume: 100 },
  harp: { stem: 'keys', bank: 0, program: 46, pan: -0.35, volume: 104 },
  glock: { stem: 'keys', bank: 0, program: 9, pan: 0.2, volume: 92 },
  hornLead: { stem: 'brass', bank: 0, program: 60, pan: -0.15, volume: 110 },
  vlnLead: { stem: 'strings', bank: 20, program: 49, pan: -0.38, volume: 110 },
};
/** The concert kit's notes: bass drum, snare, the two cymbals. */
const KIT = { bass: 36, snare: 38, crash: 57, ride: 59 };

/** Which instrument carries the tune, and where it sits. */
const LEAD = { horn: 'hornLead', strings: 'vlnLead', piano: 'piano', celesta: 'celesta', harp: 'harp' };
const RANGE = { hornLead: [55, 74], vlnLead: [67, 86], piano: [64, 84], celesta: [72, 91], harp: [62, 84] };

/** Rhythms for a two-bar phrase, in beats: [start, length]. */
const PHRASES = [
  [[0, 1.5], [1.5, 0.5], [2, 2], [4, 1], [5, 1], [6, 2]],
  [[0, 2], [2, 1], [3, 1], [4, 3], [7, 1]],
  [[0, 1], [1, 1], [2, 2], [4, 1.5], [5.5, 0.5], [6, 2]],
  [[0, 3], [3, 1], [4, 2], [6, 2]],
];

export function compose(tl) {
  const music = tl.music;
  const beat = 60 / music.bpm; const bar = beat * 4; const eighth = beat / 2;
  const r = rng(music.seed * 7777);
  const secs = sections(tl);
  const levelAt = (t) => { for (const s of secs) if (t >= s.start - 1e-6 && t < s.end - 1e-6) return s.level; return 'outro'; };
  const firstContent = secs.find((s) => ['low', 'full'].includes(s.level))?.start ?? 0;
  const chordBars = music.texture === 'still' || music.bpm < 86 ? 2 : 1;
  const chordLen = bar * chordBars;
  const degreeAt = (t) => {
    const lv = levelAt(t);
    if (lv === 'intro' || lv === 'outro' || lv === 'hit' || lv === 'dark') return 1;
    const k = Math.floor((t - firstContent + 1e-6) / chordLen);
    return music.progression[((k % music.progression.length) + music.progression.length) % music.progression.length];
  };
  const T = music.tonic;
  const end = tl.seconds;
  const parts = Object.fromEntries(Object.keys(P).map((k) => [k, { notes: [], controls: [] }]));
  const note = (part, t, dur, key, vel) => { if (t < end - 0.05) parts[part].notes.push({ t, dur: Math.min(dur, end + 2.5 - t), key, vel }); };
  const swell = (part, t0, t1, from, to, steps = 12) => { for (let i = 0; i <= steps; i++) parts[part].controls.push({ t: t0 + ((t1 - t0) * i) / steps, cc: 11, value: from + ((to - from) * i) / steps }); };

  /** The chord at t, voiced for each section of the orchestra. */
  const voices = (t, major = false) => {
    const ch = chordOf(major ? { ...music, mode: 'major' } : music, degreeAt(t)).map((x) => T + x);
    const [root, third, fifth] = ch.map(pc);
    return {
      cb: above(root, 31), vc: above(root, 43), vcFifth: above(fifth, 43),
      vla: [above(third, 55), above(fifth, 55)], vln2: [above(root, 62), above(third, 62), above(fifth, 62)],
      vln1: [above(third, 67), above(fifth, 67), above(root, 72)],
      horns: [above(third, 53), above(fifth, 57)], tpt: [above(root, 64), above(fifth, 67)],
      tbn: [above(root, 46), above(third, 50)], tuba: above(root, 33), timp: above(root, 41), timpFifth: above(fifth, 41),
      tones: [root, third, fifth],
    };
  };

  // Chord by chord: the sustained layers, the bass and the texture under each.
  const marks = new Set([0, end]);
  for (let t = firstContent; t < end; t += chordLen) marks.add(Number(t.toFixed(4)));
  for (let t = firstContent; t > 0; t -= chordLen) marks.add(Number(t.toFixed(4)));
  for (const s of secs) marks.add(Number(s.start.toFixed(4)));
  const cuts = [...marks].filter((x) => x <= end).sort((a, b) => a - b);
  for (let i = 0; i < cuts.length - 1; i++) {
    const t0 = cuts[i]; const t1 = cuts[i + 1]; const len = t1 - t0;
    if (len < 0.05) continue;
    const lv = levelAt(t0 + 0.01);
    const outro = lv === 'outro';
    const v = voices(t0 + 0.01, outro);
    const hold = outro ? end - t0 + 1.5 : len + 0.06;
    if (lv === 'dark') {
      note('vcSlow', t0, hold, v.vc, 46); note('cb', t0, hold, v.cb, 48);
      note('vln1Slow', t0, hold, above(v.tones[0], 76), 30); note('vln1Slow', t0, hold, above(v.tones[2], 76), 26);
      continue;
    }
    if (lv === 'hit') {
      for (const k of v.vln2) note('vln1Slow', t0, hold, k, 94);
      for (const k of v.vla) note('vlaSlow', t0, hold, k, 92);
      note('vcSlow', t0, hold, v.vc, 104); note('cb', t0, hold, v.cb, 104);
      for (const k of v.horns) note('horns', t0, hold, k, 100);
      for (const k of v.tpt) note('tpt', t0, 2.2, k, 96);
      for (const k of v.tbn) note('tbn', t0, 2.6, k, 94);
      note('tuba', t0, 2.6, v.tuba, 96);
      note('timp', t0, 1.2, v.timp, 112);
      parts.kit.notes.push({ t: t0, dur: 3, key: KIT.bass, vel: 110 }, { t: t0, dur: 4, key: KIT.crash, vel: 96 });
      swell('horns', t0, t0 + Math.min(hold, 4), 120, 70);
      continue;
    }
    // The close: the home chord (major, even in a minor key), held soft by strings and horns over a last timpani note.
    if (outro) {
      for (const k of v.vln2) note('vln1Slow', t0, hold, k, 62);
      for (const k of v.vla) note('vlaSlow', t0, hold, k, 60);
      note('vcSlow', t0, hold, v.vc, 66); note('cb', t0, hold, v.cb, 62);
      for (const k of v.horns) note('horns', t0 + 0.04, hold, k, 56);
      note('timp', t0, 1.6, v.timp, 70);
      parts.kit.notes.push({ t: t0, dur: 3, key: KIT.bass, vel: 58 });
      swell('horns', t0, t0 + Math.min(hold, 4), 110, 80);
      continue;
    }
    if (lv === 'intro') {
      for (const k of v.vla) note('vlaSlow', t0, hold, k, 56);
      note('vcSlow', t0, hold, v.vc, 60); note('cb', t0, hold, v.cb, 52);
      for (const k of v.horns) note('horns', t0 + 0.05, hold, k, 64);
      note('timp', t0, 1, v.timp, 70);
      continue;
    }
    // Sustained bed under every content scene: low strings, and the horns from the full sections on.
    const full = lv === 'full';
    note(music.texture === 'pizzicato' ? 'vcSlow' : 'cb', t0, hold, music.texture === 'pizzicato' ? v.vc : v.cb, full ? 70 : 54);
    if (music.texture === 'still' || lv === 'break') {
      for (const k of v.vla) note('vlaSlow', t0, hold, k, lv === 'break' ? 50 : 60);
      note('vcSlow', t0, hold, v.vc, lv === 'break' ? 54 : 64);
      for (const k of v.vln2.slice(0, 2)) note('vln1Slow', t0, hold, k, lv === 'break' ? 42 : 52);
      swell('vlaSlow', t0, t0 + len, 90, 118, 6);
      continue;
    }
    if (full) { for (const k of v.horns) note('horns', t0, hold, k, music.texture === 'march' ? 56 : 48); swell('horns', t0, t0 + len, 90, 112, 6); }
    texture(t0, t1, v, full);
  }

  /** The motion under a scene, eighth by eighth, by the film's texture. */
  function texture(t0, t1, v, full) {
    const tex = music.texture;
    const steps = Math.round((t1 - t0) / eighth);
    for (let k = 0; k < steps; k++) {
      const t = t0 + k * eighth;
      const onBeat = k % 2 === 0; const downbeat = k % 8 === 0;
      if (tex === 'march' || tex === 'ostinato') {
        const cycle = [v.vln2[0], v.vln2[2], v.vln2[1], v.vln2[2]];
        note('vln2', t, eighth * 0.55, cycle[k % 4], (onBeat ? 72 : 58) - (full ? 0 : 12));
        if (full) note('vla', t, eighth * 0.55, v.vla[k % 2], onBeat ? 66 : 54);
        if (full && tex === 'ostinato') note('vln1', t, eighth * 0.5, v.vln1[(k + 1) % 3], onBeat ? 60 : 48);
        if (onBeat) note('vc', t, eighth * 0.9, k % 4 === 0 ? v.vc : v.vcFifth, full ? 76 : 62);
      } else if (tex === 'pulse') {
        if (onBeat) { note('vla', t, beat * 0.85, v.vla[0], full ? 60 : 50); note('vln2', t, beat * 0.85, v.vln2[(k / 2) % 2 ? 2 : 1], full ? 58 : 46); }
        if (downbeat || k % 8 === 4) note('vc', t, beat * 1.8, v.vc, full ? 72 : 60);
      } else if (tex === 'pizzicato') {
        if (k % 4 === 0) note('pizz', t, 0.4, k % 8 === 0 ? v.vc - 12 : v.vcFifth - 12, 84);
        if (k % 4 === 2) for (const n of v.vla) note('pizz', t, 0.3, n, full ? 66 : 54);
        if (full && k % 8 === 7) note('pizz', t, 0.3, v.vln2[2], 58);
      }
      if (!full) continue;
      if (tex === 'march') {
        const snare = [0, 3, 4, 6, 8, 11, 12, 14];
        const at16 = [0, 1].map((h) => t + (h * eighth) / 2);
        at16.forEach((s, h) => { const i = (k % 8) * 2 + h; if (snare.includes(i)) parts.kit.notes.push({ t: s, dur: 0.2, key: KIT.snare, vel: i % 8 === 0 ? 62 : 40 }); });
        if (k % 4 === 0) parts.kit.notes.push({ t, dur: 0.6, key: KIT.bass, vel: downbeat ? 70 : 52 });
      }
      if ((tex === 'march' || tex === 'ostinato' || tex === 'pulse') && downbeat && Math.round((t - firstContent) / bar) % 2 === 0) note('timp', t, 0.8, v.timp, tex === 'march' ? 82 : 66);
    }
  }

  // The tune: two-bar phrases over full scenes, chord tones on the strong beats, stepping between them.
  const lead = LEAD[music.lead];
  const [lo, hi] = RANGE[lead];
  let prev = Math.round((lo + hi) / 2);
  let phrase = 0;
  for (let t = firstContent; t < end; t += bar * 2, phrase++) {
    if (phrase % 4 === 3) continue;
    const pattern = PHRASES[Math.floor(r() * PHRASES.length)];
    const rising = phrase % 2 === 0;
    for (const [b, d] of pattern) {
      const at = t + b * beat;
      const lv = levelAt(at);
      if (lv !== 'full' && !(lv === 'break' && lead === 'piano')) continue;
      if (at + d * beat > end - bar) continue;
      const v = voices(at);
      const strong = b % 2 === 0;
      const pool = [];
      for (let k = lo; k <= hi; k++) {
        const inScale = SCALES[music.mode].includes(pc(k - T)) || (music.mode === 'minor' && degreeAt(at) === 5 && pc(k - T) === 11);
        if (strong ? v.tones.includes(pc(k)) : inScale) pool.push(k);
      }
      const want = prev + (rising ? 2 : -2) + Math.round((r() - 0.5) * 4);
      const k = pool.reduce((best, x) => (Math.abs(x - want) < Math.abs(best - want) ? x : best), pool[0] ?? prev);
      const vel = lead === 'hornLead' ? 80 : lead === 'vlnLead' ? 80 : 76;
      note(lead, at, d * beat * (lead === 'celesta' || lead === 'harp' ? 1.6 : 0.96), k, vel + (strong ? 6 : 0));
      if (lead === 'piano' && strong) note('piano', at, d * beat, k - 12, vel - 18);
      prev = k;
    }
  }

  // The cold open: single piano notes over the low strings, and a timpani roll into the hit.
  for (const s of secs.filter((x) => x.level === 'dark')) {
    const v = voices(s.start);
    const line = [above(v.tones[2], 64), above(v.tones[1], 64), above(v.tones[2], 64) + 12, above(v.tones[0], 64)];
    for (let t = s.start + 0.4, j = 0; t < s.end - 1; t += beat * 2, j++) note('piano', t, beat * 3, line[j % 4], 50 + (j % 2) * 6);
    roll('timp', s.end - 2.4, s.end, v.timp, 30, 96);
  }
  // A lift: a cymbal roll swelling into the scene, and a crash on it. A build: the snare rolls across the scene.
  for (const s of secs) {
    if (s.cue === 'lift' && s.level !== 'outro') { roll('kit', s.start - bar, s.start, KIT.ride, 18, 70); parts.kit.notes.push({ t: s.start, dur: 3, key: KIT.crash, vel: 80 }); }
    if (s.cue === 'build') roll('kit', s.start, s.end, KIT.snare, 22, 64);
  }
  const last = secs[secs.length - 1];
  roll('timp', last.start - 1.6, last.start, voices(last.start).timp, 34, 74);
  if (tl.kind === 'chapter') {
    const v = voices(0);
    const fig = lead === 'hornLead' || lead === 'vlnLead' ? 'harp' : lead;
    [0, 1, 2].forEach((j) => note(fig, 0.15 + j * eighth, beat * 2, above(v.tones[j], 67), 66));
  }
  outcomeMarks(tl, note);

  function roll(part, t0, t1, key, v0, v1) {
    const step = Math.max(0.06, beat / 6);
    for (let t = t0; t < t1; t += step) {
      const k = (t - t0) / (t1 - t0);
      const n = { t, dur: step * 1.5, key, vel: v0 + (v1 - v0) * k ** 1.6 };
      if (part === 'kit') parts.kit.notes.push(n); else note(part, n.t, n.dur, n.key, n.vel);
    }
  }
  return parts;
}

/**
 * The trailer: the glockenspiel strikes as each of the ten outcomes takes its mark, on the scene's first frame,
 * climbing the minor pentatonic over the film's tonic through the ten.
 */
function outcomeMarks(tl, note) {
  if (tl.kind !== 'trailer') return;
  const steps = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22];
  let i = 0;
  for (const s of tl.scenes) {
    if (!s.outcome) continue;
    note('glock', s.start + 0.02, 1.2, tl.music.tonic + 24 + steps[i % steps.length], 96);
    i++;
  }
}

function readWav(path) {
  const b = readFileSync(path);
  let o = 12; let ch = 2; let data = null;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4); const n = b.readUInt32LE(o + 4);
    if (id === 'fmt ') ch = b.readUInt16LE(o + 10);
    if (id === 'data') data = b.subarray(o + 8, o + 8 + n);
    o += 8 + n + (n & 1);
  }
  if (!data) throw new Error(`no audio in ${path}`);
  const frames = data.length / 4 / ch;
  const L = new Float32Array(frames); const R = new Float32Array(frames);
  for (let i = 0; i < frames; i++) { L[i] = data.readFloatLE(i * 4 * ch); R[i] = data.readFloatLE(i * 4 * ch + (ch > 1 ? 4 : 0)); }
  return { L, R };
}

/**
 * Play each stem (strings, brass, drums, keys) through FluidSynth, dry, at 48 kHz in floating point, and return the
 * four stereo signals for the mix.
 */
export function performStems(tl, parts, work) {
  mkdirSync(work, { recursive: true });
  const stems = {};
  for (const stem of ['strings', 'brass', 'drums', 'keys']) {
    let channel = 0;
    const list = Object.entries(P).filter(([k, p]) => p.stem === stem && parts[k].notes.length).map(([k, p]) => {
      const ch = p.channel ?? (channel === 9 ? ++channel : channel);
      if (p.channel === undefined) channel = ch + 1;
      return { ...p, channel: ch, notes: parts[k].notes, controls: parts[k].controls };
    });
    if (!list.length) continue;
    const mid = join(work, `${tl.id}-${stem}.mid`); const wav = join(work, `${tl.id}-${stem}.wav`);
    writeMidi(mid, list, { bpm: tl.music.bpm });
    const r = spawnSync('fluidsynth', ['-ni', '-q', '-F', wav, '-r', String(SR), '-O', 'float', '-T', 'wav', '-g', '0.6', '-R', '0', '-C', '0', '-o', 'synth.polyphony=1024', soundfont(), mid], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`fluidsynth ${stem}: ${r.stderr}`);
    stems[stem] = readWav(wav);
  }
  return stems;
}
