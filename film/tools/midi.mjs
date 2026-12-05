import { writeFileSync } from 'node:fs';

/**
 * A Standard MIDI File (type 1) from parts written in seconds at one tempo: what FluidSynth plays the score from.
 * Each part is one channel with one instrument: { channel, bank, program, volume, pan, notes, controls }.
 */
const PPQ = 960;

const vlq = (n) => {
  const out = [n & 0x7f];
  for (n >>= 7; n > 0; n >>= 7) out.unshift((n & 0x7f) | 0x80);
  return out;
};
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const clamp7 = (v) => Math.max(0, Math.min(127, Math.round(v)));

function chunk(type, bytes) {
  return [...Buffer.from(type, 'ascii'), ...u32(bytes.length), ...bytes];
}

function track(events) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const bytes = [];
  let last = 0;
  for (const e of events) { bytes.push(...vlq(Math.max(0, e.tick - last)), ...e.data); last = Math.max(last, e.tick); }
  bytes.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', bytes);
}

/**
 * Write the parts to `path`. Notes are { t, dur, key, vel } in seconds; controls are { t, cc, value }. Note-offs sort
 * before note-ons at the same tick, so a repeated note is struck again rather than cut.
 */
export function writeMidi(path, parts, { bpm }) {
  const tick = (s) => Math.round((s * bpm * PPQ) / 60);
  const tempo = Math.round(60_000_000 / bpm);
  const head = chunk('MThd', [0, 1, 0, parts.length + 1, (PPQ >> 8) & 255, PPQ & 255]);
  const conductor = track([{ tick: 0, order: 0, data: [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] }]);
  const tracks = parts.map((p) => {
    const ch = p.channel & 15;
    const ev = [];
    if (ch !== 9) ev.push({ tick: 0, order: 0, data: [0xb0 | ch, 0, clamp7(p.bank ?? 0)] }, { tick: 0, order: 0, data: [0xb0 | ch, 32, 0] });
    ev.push({ tick: 0, order: 1, data: [0xc0 | ch, clamp7(p.program ?? 0)] });
    ev.push({ tick: 0, order: 2, data: [0xb0 | ch, 7, clamp7(p.volume ?? 100)] }, { tick: 0, order: 2, data: [0xb0 | ch, 10, clamp7(64 + (p.pan ?? 0) * 63)] });
    ev.push({ tick: 0, order: 2, data: [0xb0 | ch, 11, 127] });
    for (const c of p.controls ?? []) ev.push({ tick: tick(c.t), order: 3, data: [0xb0 | ch, c.cc, clamp7(c.value)] });
    for (const n of p.notes) {
      if (n.vel <= 0 || n.dur <= 0) continue;
      const on = tick(n.t);
      ev.push({ tick: on, order: 5, data: [0x90 | ch, clamp7(n.key), Math.max(1, clamp7(n.vel))] });
      ev.push({ tick: Math.max(on + 1, tick(n.t + n.dur)), order: 4, data: [0x80 | ch, clamp7(n.key), 0] });
    }
    return track(ev);
  });
  writeFileSync(path, Buffer.from([...head, ...conductor, ...tracks.flat()]));
}
