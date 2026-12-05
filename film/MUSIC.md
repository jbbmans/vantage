# The films' music and its licences

Every film has its own score, written for it. Nothing in it is a recording of someone else's music: the notes are
Vantage's own, composed by `tools/orchestra.mjs` from each film's timeline, and the sounds are recorded instruments
from a soundfont whose licence allows this use. The same applies to the effects under the footage (the cuts, the clicks
and the keys), which `tools/score.mjs` makes from noise and filters.

## How a score is made

1. `tools/orchestra.mjs` reads the film's timeline and its `music` entry in `src/script.ts` (key, mode, tempo, texture
   and lead) and writes the parts: strings, brass, timpani and orchestral percussion, and keys (piano, celesta, harp,
   glockenspiel). Every film gets the same shape: a quiet start, the body under the footage, a lift at each section,
   and a soft close on the home chord under the end card.
2. `tools/midi.mjs` writes each group as a standard MIDI file, and FluidSynth plays it on the pinned soundfont, one
   stem a group, at 48 kHz.
3. `tools/score.mjs` mixes the stems with the effects in a hall reverb and brings the mix to the loudness standard
   (`src/kit/standard.ts`: -16 LUFS integrated, a true peak no higher than -2 dBTP before the encoder).

The score is deterministic: the same timeline, seed and soundfont give the same notes.

## What it is played on

| What | Version | Licence |
| --- | --- | --- |
| MuseScore General soundfont, `MuseScore_General_Full.sf3` | Debian and Ubuntu package `musescore-general-soundfont` 0.2.1-1, SHA-256 `f9a37b36655f23e167c66ec91bef6097c8e99be29286219a54062919eb41aeae` | MIT, with parts CC0 and public domain (below) |
| FluidSynth, the player | 2.3.4 (package `fluidsynth`) | LGPL 2.1 or later; run as a program, not shipped or linked |

The soundfont's own record of where its instruments come from (the package's `copyright` file):

- **Ensemble strings:** Versilian Studios Chamber Orchestra 2.1.1 Community Edition, by Sam Gossner, Simon Dalzell and
  Elan Hickler (Soundemote). CC0.
- **Marching drums:** MuseScore Drumline, by S. Christian Collins and Amir Oosman. CC0.
- **Marching cymbals:** open crash samples from the Versilian Community Sample Library, by Sam Gossner. CC0.
- **Piano:** Splendid Grand, from the AKAI S5000 library. Public domain.
- **The rest** (brass, timpani, orchestra kit, celesta, harp, glockenspiel): Fluid (R3) GM, by Frank Wen and the people
  he credits, in the mono version by Michael Cowgill. MIT.
- **The adaptation as MuseScore General:** S. Christian Collins, 2018 to 2021. MIT.

The films carry no part of the soundfont, only what it played. The MIT notice is kept here all the same:

> Fluid (R3) GM SoundFont: Copyright (c) 2000-2002, 2008 Frank Wen. Mono version: Copyright (c) 2014-2017 Michael
> Cowgill. Temple Blocks instrument: Copyright (c) 2002 Ethan Winer. Drumline Cymbals: Copyright (c) 2016 Michael
> Schorsch. Adaptation for MuseScore General: Copyright (c) 2018-2021 S. Christian Collins.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Which films have it

| Film | Score |
| --- | --- |
| The trailer | This score, recorded 2026-12-05 |
| The thirteen Field guide chapters | Their earlier score, synthesised in code with no samples, until they are recorded again on this kit |

The earlier score was also Vantage's own, made from oscillators and noise, so it owes no licence.

## Changing the soundfont

Another soundfont is a change to this file and to `toolchain.json` together: its package, version, checksum and the
licence of every instrument the score uses. `npm --prefix film run doctor` fails when the installed soundfont's
checksum is not the one pinned there.
