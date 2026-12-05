/**
 * The film kit's numbers: one set for every film, so the trailer and the chapters read, cut and sound alike. The
 * render tools and the tests both read them from here.
 */

/**
 * Loudness, by EBU R 128 measurement. -16 LUFS is AES TD1008's distribution figure for music on streaming and
 * on-demand services; the true peak is measured on the published file's decoded audio, so it includes the AAC
 * encoder's overshoot. The mix is limited lower than the ceiling to leave the encoder that room.
 */
export const LOUDNESS = { integrated: -16, tolerance: 1, truePeak: -1, mixPeak: -2, range: 11 } as const;

export interface Loudness { integrated: number; truePeak: number }

export const withinLoudness = (m: Loudness) =>
  Number.isFinite(m.integrated) && Number.isFinite(m.truePeak)
  && Math.abs(m.integrated - LOUDNESS.integrated) <= LOUDNESS.tolerance && m.truePeak <= LOUDNESS.truePeak;

/** The picture and the sound every published film is encoded to. */
export const ENCODE = {
  width: 1920, height: 1080, fps: 30, video: 'h264', audio: 'aac', sampleRate: 48000, audioBitrate: '192k',
  crf: 20, maxRate: '5M', bufferSize: '10M',
} as const;

/**
 * Edit rules. A card stays up as long as it takes to read (1.1 s, then 0.3 s a word, never under 2.4 s), rounded up
 * to the next half bar of the film's tempo so every change of card lands on the beat. The title and end cards hold
 * long enough to read the mark and the name; a take dissolves into the next over a third of a second.
 */
export const EDIT = { readBase: 1.1, readPerWord: 0.3, minCard: 2.4, titleCard: 3.6, endCard: 4.6, dissolveFrames: 10, fadeOutFrames: 15 } as const;

export const readingSeconds = (text: string) => {
  if (!text.trim()) return 0;
  return EDIT.readBase + text.trim().split(/\s+/).length * EDIT.readPerWord;
};
