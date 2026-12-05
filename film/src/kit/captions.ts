/**
 * A film's caption track (WebVTT), written from its timeline: every card it writes, at the moment it is on screen, and
 * the sound in brackets where nothing is written. The films have no speech, so the cues carry the words on screen in a
 * form the viewer can restyle, enlarge or have read out, beside the transcript under the player.
 */

export interface CaptionCard { text: string; start: number; end: number }
export interface CaptionScene { start: number; end: number; cards: CaptionCard[] }
export interface CaptionFilm { seconds: number; scenes: CaptionScene[] }

/** Caption lines of at most 42 characters, two lines to a cue: the usual limits for subtitles that are read, not skimmed. */
export const CAPTION = { lineChars: 42, lines: 2 } as const;

const stamp = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const sec = Math.floor(ms / 1000) % 60;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}.${pad(ms % 1000, 3)}`;
};

const escapeCue = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Words into lines no longer than the limit; a word longer than a line keeps a line of its own. */
export function wrap(text: string, width: number = CAPTION.lineChars): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.trim().split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > width) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
  }
  return lines;
}

export interface Cue { start: number; end: number; lines: string[] }

/** As few lines as the limit allows, made as even as they can be, so no line ends on a word left over. */
export function balance(text: string): string[] {
  const lines = wrap(text);
  let best = lines;
  for (let w = CAPTION.lineChars - 1; w >= 10; w--) {
    const next = wrap(text, w);
    if (next.length !== lines.length) break;
    best = next;
  }
  return best;
}

/** A card too long for one cue is split into cues of two lines, each on screen for its share of the card's time. */
function cardCues(card: CaptionCard): Cue[] {
  const lines = balance(card.text);
  const groups: string[][] = [];
  for (let i = 0; i < lines.length; i += CAPTION.lines) groups.push(lines.slice(i, i + CAPTION.lines));
  const weight = groups.map((g) => g.join(' ').length);
  const total = weight.reduce((a, b) => a + b, 0);
  let t = card.start;
  return groups.map((g, i) => {
    const end = i === groups.length - 1 ? card.end : t + ((card.end - card.start) * weight[i]) / total;
    const cue = { start: t, end, lines: g };
    t = end;
    return cue;
  });
}

/** The sound, where a scene writes nothing: the music under the title, and its close under the end card. */
const soundCue = (scene: CaptionScene, last: boolean): Cue => ({ start: scene.start, end: scene.end, lines: [last ? '[Music ends]' : '[Music]'] });

export function captionCues(film: CaptionFilm): Cue[] {
  const cues: Cue[] = [];
  film.scenes.forEach((scene, i) => {
    const written = scene.cards.filter((c) => c.text.trim());
    if (!written.length) cues.push(soundCue(scene, i === film.scenes.length - 1));
    else for (const card of written) cues.push(...cardCues(card));
  });
  return cues;
}

export function webvtt(film: CaptionFilm): string {
  const body = captionCues(film).map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.lines.map(escapeCue).join('\n')}`);
  return `WEBVTT\n\n${body.join('\n\n')}\n`;
}

/** The words of every cue that is not a sound, joined: what the film writes, for a check against its transcript. */
export const captionWords = (film: CaptionFilm) =>
  captionCues(film).filter((c) => !/^\[.*\]$/.test(c.lines.join(' '))).map((c) => c.lines.join(' ')).join(' ');
