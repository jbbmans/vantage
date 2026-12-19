/**
 * Every film, as the cards that appear on screen. There is no narration: the text carries the film, and the
 * music is timed to it. A scene holds one or more cards, shown one after another over the same picture.
 */

export interface Scene {
  id: string;
  /** What appears on screen, one card at a time. A card may hold a short list after a line break. */
  cards: string[];
  /** A floor, in seconds, for scenes whose action needs longer than their words. */
  min?: number;
  /** What the score does at the start of this scene. */
  cue?: 'hit' | 'lift' | 'drop' | 'build' | 'resolve';
  /** The trailer: which of the ten outcomes the scene shows, as its label reads on screen. */
  outcome?: string;
  /** A chapter: the step this scene teaches, as it reads in the guide's opening list and over the words. */
  step?: string;
}

export type Mode = 'major' | 'minor';

export interface Music {
  /** MIDI note of the key's tonic, in the octave around middle C. */
  tonic: number;
  mode: Mode;
  bpm: number;
  /** Scale degrees, 1-based: [1, 6, 3, 7] is i–VI–III–VII in minor. */
  progression: number[];
  /** How the orchestra moves under the cards: a march with snare, a string ostinato, a pulse, pizzicato, or held chords. */
  texture: 'march' | 'ostinato' | 'pulse' | 'pizzicato' | 'still';
  /** The instrument that carries the tune. */
  lead: 'horn' | 'strings' | 'piano' | 'celesta' | 'harp';
  seed: number;
}

export interface Film {
  id: string;
  title: string;
  /** Published slot in src/config/videos.ts. */
  slot: string;
  kind: 'trailer' | 'chapter';
  /** Field guide number, for chapters. */
  n?: number;
  music: Music;
  scenes: Scene[];
}

/**
 * The trailer: the product as it ships, outcome by outcome, in a fixed order. Every
 * scene after the title is the real application in the synthetic demo; `outcome` is the label above its words, and the
 * scene's id says which of the ten it is. It says nothing a public site would: no address, no sign-up, no hosting claim.
 */
export const TRAILER: Film = {
  id: 'trailer', title: 'Vantage, the trailer', slot: 'trailer', kind: 'trailer',
  music: { tonic: 57, mode: 'minor', bpm: 96, progression: [1, 6, 3, 7], texture: 'march', lead: 'horn', seed: 41 },
  scenes: [
    { id: 't-open', cards: ['The work gets done every day. Vantage keeps it on the record.'], min: 5 },
    { id: 't-title', cue: 'hit', cards: [''], min: 3.6 },
    { id: 't-dashboard', outcome: 'Marine dashboard', cue: 'lift', cards: ['Today starts with what needs you: the work you hold, what’s due and what’s overdue.'], min: 6.5 },
    { id: 't-personnel', outcome: 'Personnel', cards: ['Personnel lists every Marine’s billet, supervisor and roles.', 'A Marine’s page shows only what they shared, and opening it is logged.'], min: 8 },
    { id: 't-records', outcome: 'Records', cards: ['Log what you did in one line.', 'Vantage reads the numbers. You check them and save.'], min: 8.5 },
    { id: 't-duty', outcome: 'Duty', cards: ['Duty is scored by your Unit Instance’s published policy, and counts once a reviewer approves it.'], min: 7 },
    { id: 't-training', outcome: 'Training', cards: ['Attach the certificate to the training it proves. Vantage checks the file is what it says it is.'], min: 7 },
    { id: 't-work', outcome: 'FM workflows', cue: 'build', cards: ['Financial work comes to one queue. Claim a case and it’s yours.', 'Its written procedure shows the next step.'], min: 8.5 },
    { id: 't-errors', outcome: 'Error analysis', cards: ['File each error report as it stood. Vantage shows what’s new, still open, reopened and resolved.'], min: 7 },
    { id: 't-diagnosis', outcome: 'Case guidance', cards: ['Every case is diagnosed by written rules, not AI, and every recommendation names its source.'], min: 7 },
    { id: 't-reports', outcome: 'Reports', cue: 'lift', cards: ['Every report prints or files as a PDF: a Marine’s record, the unit’s output, its training and its duty.'], min: 7 },
    { id: 't-analytics', outcome: 'Analytics', cards: ['The unit dashboard counts shared records only, and every figure opens the records behind it.'], min: 7 },
    { id: 't-close', cue: 'drop', cards: ['Each command runs its own Unit Instance, kept apart from every other.', 'Unit Managers govern it. Vantage Administrators run the service.'], min: 8 },
    { id: 't-end', cue: 'resolve', cards: [''], min: 5 },
  ],
};

/**
 * A chapter: its opening lists what the guide covers (each scene's step, in order), then the scenes, then the end card.
 */
const chapter = (id: string, n: number, title: string, music: Music, scenes: Scene[]): Film => ({
  id, title, slot: id, kind: 'chapter', n, music,
  scenes: [
    { id: `${id}-title`, cue: 'hit', cards: [`In this guide: ${scenes.map((s) => `${s.step}.`).join(' ')}`] },
    ...scenes,
    { id: `${id}-end`, cue: 'resolve', cards: [''] },
  ],
});

export const CHAPTERS: Film[] = [
  chapter('quick-log', 1, 'Quick Log',
    { tonic: 64, mode: 'major', bpm: 104, progression: [1, 5, 6, 4], texture: 'ostinato', lead: 'celesta', seed: 21 }, [
      { id: 'ql-open', step: 'Open Quick Log', cards: ['Press N from any page.'] },
      { id: 'ql-type', step: 'Type what you did', cards: ['Type it the way you’d say it.'], min: 5.5 },
      { id: 'ql-read', step: 'Check what it read', cards: ['Vantage fills in the count, the dollar amount, the system and the date.'], min: 6 },
      { id: 'ql-save', step: 'Save it', cards: ['Look it over, fix anything that’s off, and save.'], min: 7 },
      { id: 'ql-offline', step: 'Log without a connection', cue: 'drop', cards: ['No connection? It saves on your device and syncs later.'], min: 8 },
    ]),
  chapter('queue', 2, 'Working a case',
    { tonic: 55, mode: 'minor', bpm: 92, progression: [1, 4, 6, 5], texture: 'pulse', lead: 'harp', seed: 22 }, [
      { id: 'q-queue', step: 'Find your section’s work', cards: ['Your section’s open work is all in one queue.'] },
      { id: 'q-claim', step: 'Claim a case', cards: ['Claim a case and it moves to your list.', 'Claiming a case doesn’t give you credit. The work you log on it does.'], min: 8 },
      { id: 'q-step', step: 'Follow the procedure', cards: ['The procedure shows the next step and only asks for what that step needs.'], min: 7 },
      { id: 'q-calc', step: 'Let Vantage do the math', cards: ['Enter what you found and Vantage does the math, showing every number it used.'], min: 7 },
      { id: 'q-decide', step: 'Record the decision', cards: ['If a step needs evidence first, it tells you up front.'], min: 8 },
      { id: 'q-history', step: 'Read the case history', cue: 'lift', cards: ['Everything you do goes into the case history under your name.', 'If you hand the case off, you each keep credit for your own part.'], min: 8 },
    ]),
  chapter('reading-a-balance', 3, 'Reading a balance',
    { tonic: 65, mode: 'major', bpm: 88, progression: [1, 2, 6, 5], texture: 'pizzicato', lead: 'piano', seed: 23 }, [
      { id: 'b-ref', step: 'Open the desk reference', cards: ['The FMRA desk reference is built in, with a source for everything in it.'] },
      { id: 'b-enter', step: 'Enter the amounts', cards: ['Enter the commitment, obligation, delivered and paid amounts.'], min: 6 },
      { id: 'b-read', step: 'Read what’s still open', cards: ['Vantage shows what’s still open, what could be causing it, who can fix it, and what proves it’s fixed.'], min: 7 },
      { id: 'b-dash', step: 'Mark what isn’t shown', cards: ['A dash on a report doesn’t mean zero. Mark it as “not shown.”'], min: 5 },
      { id: 'b-case', step: 'Open a case', cards: ['Open a case from here and the numbers carry over, along with where they came from.'], min: 8 },
    ]),
  chapter('record', 4, 'Your record',
    { tonic: 60, mode: 'major', bpm: 96, progression: [6, 4, 1, 5], texture: 'pulse', lead: 'piano', seed: 24 }, [
      { id: 'r-three', step: 'Know the three parts', cards: ['Your record keeps three things separate.', 'Work you’re holding. That isn’t credit yet.', 'Work you contributed to, counted from the case itself.', 'Things you logged yourself.'] },
      { id: 'r-count', step: 'Count each document once', cards: ['A document only counts once, no matter how many entries it took.'], min: 5 },
      { id: 'r-draft', step: 'Draft from a case', cards: ['From any case you worked, you can start a private draft using only your own facts.'], min: 6 },
      { id: 'r-keep', step: 'Keep it on your record', cards: ['Save it and it’s added to your record with a link to the case.'], min: 5 },
    ]),
  chapter('report-studio', 5, 'Report Studio',
    { tonic: 58, mode: 'major', bpm: 90, progression: [1, 3, 4, 5], texture: 'pizzicato', lead: 'piano', seed: 25 }, [
      { id: 's-intro', step: 'Open Report Studio', cards: ['Report Studio helps you put what you’ve logged into your JEPES or FITREP.'], min: 5 },
      { id: 's-period', step: 'Pick the period', cards: ['Pick the period and the entries you want to cite.'], min: 6 },
      { id: 's-facts', step: 'Check each entry', cards: ['Click any cited entry to check it while you write.', 'If one of those entries changes while you’re writing, it won’t save until you look at it again.'], min: 9 },
      { id: 's-save', step: 'Save a version', cards: ['Each saved version is locked to exactly what it cited.'] },
    ]),
  chapter('unit-dashboard', 6, 'Leading a section',
    { tonic: 62, mode: 'minor', bpm: 100, progression: [1, 7, 6, 7], texture: 'march', lead: 'strings', seed: 26 }, [
      { id: 'l-today', step: 'Start on Today', cards: ['If you lead a section, Today shows your section first.', 'What’s unassigned, overdue, blocked, or waiting on someone else.'] },
      { id: 'l-proc', step: 'Read the counts', cards: ['How many open commitments, undelivered orders and UMTs you have.'] },
      { id: 'l-work', step: 'See the workload', cards: ['Workload shows who’s holding what, and explains what each number means.'], min: 5 },
      { id: 'l-limits', step: 'Know what counts miss', cards: ['These counts don’t measure effort. Zero logged doesn’t mean zero done.'], min: 5 },
    ]),
  chapter('first-week', 7, 'Your first week',
    { tonic: 55, mode: 'major', bpm: 108, progression: [1, 4, 6, 5], texture: 'ostinato', lead: 'celesta', seed: 27 }, [
      { id: 'fw-invite', step: 'Set your password', cards: ['Day one, you’ll get an email with your username and a link to set your password.'], min: 9 },
      { id: 'fw-list', step: 'Follow the checklist', cards: ['Today has a short checklist for your first week. Items check off as you do them.'] },
      { id: 'fw-secure', step: 'Secure your account', cards: ['Start by adding a passkey or an authenticator app to your account.'], min: 5 },
      { id: 'fw-profile', step: 'Check your profile', cards: ['Check your profile. Your rank sets whether you get JEPES or FITREP.'], min: 5.5 },
      { id: 'fw-first', step: 'Log your first activity', cards: ['Log one thing you did. One sentence is enough.'], min: 6.5 },
      { id: 'fw-team', step: 'Meet your team', cards: ['By Friday, meet your team: who is on it, and the goals it and its command are working toward.'], min: 7 },
    ]),
  chapter('visibility', 8, 'Who can see what',
    { tonic: 57, mode: 'minor', bpm: 84, progression: [1, 6, 4, 5], texture: 'still', lead: 'piano', seed: 28 }, [
      { id: 'v-choose', step: 'Choose who can see it', cards: ['When you save an entry, you pick who can see it.'], min: 6 },
      { id: 'v-private', step: 'Only me', cards: ['Only me: never visible to your leaders or your unit.'] },
      { id: 'v-unit', step: 'Share with unit', cards: ['Share with unit: leaders who hold the View shared records permission can read it.'] },
      { id: 'v-says', step: 'See who can see it', cards: ['Every entry shows who can see it, right at the top.'], min: 6 },
      { id: 'v-never', step: 'What stays private', cards: ['Saved forms and drafts from your work are yours alone, and so is your career plan.', 'When a leader opens your record, that gets logged.'] },
    ]),
  chapter('import', 9, 'Importing a spreadsheet',
    { tonic: 64, mode: 'minor', bpm: 110, progression: [1, 6, 3, 7], texture: 'ostinato', lead: 'harp', seed: 29 }, [
      { id: 'i-bring', step: 'Bring the spreadsheet', cards: ['Bring in the spreadsheet your section already uses. Your original file isn’t changed.'], min: 6 },
      { id: 'i-map', step: 'Match the columns', cards: ['Vantage reads the column headers and guesses what each one is. Fix any it got wrong.'] },
      { id: 'i-preview', step: 'Preview every row', cards: ['Before anything is saved, you see exactly what will happen to every row.'] },
      { id: 'i-run', step: 'Run the import', cards: ['Each row becomes an item in the queue, linked back to its row in the file.'], min: 9 },
      { id: 'i-again', step: 'Import again safely', cards: ['Import the same file again and nothing gets duplicated.'], min: 6 },
    ]),
  chapter('analysis', 10, 'Reading the analysis',
    { tonic: 60, mode: 'minor', bpm: 90, progression: [1, 4, 7, 3], texture: 'pulse', lead: 'piano', seed: 30 }, [
      { id: 'a-open', step: 'Open Analysis', cards: ['Analysis, under Evaluations & Reports, shows what your record actually says before you use it.'] },
      { id: 'a-units', step: 'Keep units apart', cards: ['Hours, kilometers and dollars are kept separate and never added together.'] },
      { id: 'a-summary', step: 'Read the summary', cards: ['The summary shows how often you log, your longest gap, and whether a few entries carry the total.'] },
      { id: 'a-coverage', step: 'Fix missing details', cards: ['Coverage points out entries missing details, so you can fix them before a report uses them.'] },
      { id: 'a-behind', step: 'Open the entries behind a number', cards: ['On Today, click a total to see the entries behind it.'], min: 5 },
    ]),
  chapter('counseling', 11, 'Counseling',
    { tonic: 65, mode: 'major', bpm: 80, progression: [1, 6, 4, 5], texture: 'still', lead: 'strings', seed: 31 }, [
      { id: 'c-record', step: 'Record a counseling', cards: ['Record a counseling from the Marine’s page: what went well, what to work on, and goals.'], min: 10 },
      { id: 'c-save', step: 'Finalize it', cards: ['Finalize it and it goes on their record with the date and your name. Until then, only you see the draft.'], min: 5 },
      { id: 'c-ack', step: 'The Marine acknowledges', cards: ['They open it under Records and acknowledge it.', 'Acknowledging means they read it. It doesn’t mean they agree.'], min: 7 },
      { id: 'c-both', step: 'Both see one record', cards: ['You both see the same record, marked acknowledged.'] },
    ]),
  chapter('setup', 12, 'Setting up Vantage',
    { tonic: 62, mode: 'major', bpm: 96, progression: [1, 5, 6, 4], texture: 'pulse', lead: 'horn', seed: 32 }, [
      { id: 'su-first', step: 'Create the first account', cards: ['On first launch, create the first Lead Vantage Administrator account and the first Unit Instance.'], min: 13 },
      { id: 'su-console', step: 'Open the console', cards: ['The Unit Manager console runs your Unit Instance: its people, units, roles, retention and settings.'], min: 6 },
      { id: 'su-settings', step: 'Decide who may look inside', cards: ['Under Settings, Vantage support looks inside your Unit Instance only after a Lead Unit Manager approves.'], min: 6 },
      { id: 'su-units', step: 'Build your chain of command', cards: ['Build your chain of command under Units and teams. A leader holds every permission in their unit and the units beneath it.'], min: 10 },
      { id: 'su-people', step: 'Add people', cards: ['Import your roster under People, then email everyone their username and a link to choose a password.'], min: 10 },
    ]),
  chapter('governance', 13, 'Retention and privacy',
    { tonic: 58, mode: 'minor', bpm: 86, progression: [1, 6, 7, 1], texture: 'pulse', lead: 'piano', seed: 33 }, [
      { id: 'g-sched', step: 'Turn on retention', cards: ['Retention is off until you turn it on, one record type at a time. Each schedule lists its authority.'], min: 9 },
      { id: 'g-preview', step: 'Preview deletions', cards: ['Preview what would be deleted before anything runs.'], min: 5 },
      { id: 'g-hold', step: 'Place a legal hold', cards: ['A legal hold blocks any deletion it covers, even if a schedule says otherwise.'], min: 7 },
      { id: 'g-inventory', step: 'Read the privacy inventory', cards: ['The privacy inventory is built from the live database every time you open it, so it stays current.'], min: 7 },
      { id: 'g-export', step: 'Export it', cards: ['Export it for your privacy impact assessment.'], min: 5 },
    ]),
];

export const FILMS: Film[] = [TRAILER, ...CHAPTERS];

/** How long a card needs on screen: one rule for every film (the kit's edit rules). */
export { readingSeconds } from './kit/standard.ts';
