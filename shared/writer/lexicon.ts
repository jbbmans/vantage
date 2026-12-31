/**
 * What the writer knows about words: the verbs evaluation writing runs on and what each says about the work, the
 * phrases that pad a sentence without adding a fact, and the units that measure effort rather than count things done.
 * Everything here is used to read an entry or to rewrite it without changing what it claims; a word that would change
 * the claim ("helped" into "led") is only ever suggested, never substituted.
 */

/** What a verb says the Marine did. Each kind leans toward an area (AREA_FOR_KIND) and a FITREP attribute (attributes.ts). */
export type VerbKind =
  | 'execute' | 'finance' | 'fix' | 'analyze' | 'build' | 'improve' | 'plan' | 'lead' | 'develop' | 'care'
  | 'communicate' | 'qualify' | 'learn' | 'serve' | 'support' | 'maintain' | 'admin';

export interface VerbEntry {
  lemma: string;
  past: string;
  kind: VerbKind;
  /** 3 names a result the Marine owned; 2 is plain; 1 hides who did the work ("helped", "assisted"). */
  strength: 1 | 2 | 3;
}

/**
 * Which forms of a verb the writer reads as that verb. Most take all four. A verb whose other forms are as often nouns
 * ("Moves coordinated", "Returns processed", "Order of merit") is read only as the past ("Moved 40 boxes"), or as the
 * past and the "-ing" form ("Ordering repair parts"), so a title that opens with the noun stays a noun phrase.
 */
type Forms = 'all' | 'past' | 'past and gerund';

// lemma, past (blank when regular), kind, strength, and which forms read as the verb (all, unless said)
const VERBS: Array<[string, string, VerbKind, 1 | 2 | 3, Forms?]> = [
  // Getting the work done.
  ['execute', '', 'execute', 3], ['complete', '', 'execute', 2], ['process', '', 'execute', 2], ['clear', '', 'execute', 3],
  ['close', '', 'execute', 3], ['deliver', '', 'execute', 3], ['accomplish', '', 'execute', 3], ['achieve', '', 'execute', 3],
  ['submit', 'submitted', 'execute', 2], ['finish', '', 'execute', 2], ['conduct', '', 'execute', 2], ['perform', '', 'execute', 2],
  ['run', 'ran', 'execute', 2], ['operate', '', 'execute', 2], ['handle', '', 'execute', 1], ['issue', '', 'execute', 2],
  ['ship', 'shipped', 'execute', 2], ['receive', '', 'execute', 2], ['inventory', 'inventoried', 'execute', 2], ['inspect', '', 'execute', 2],
  ['account', '', 'execute', 2], ['check', '', 'execute', 2], ['dispatch', '', 'execute', 2], ['coordinate', '', 'plan', 2], ['schedule', '', 'plan', 2],
  ['return', '', 'execute', 2, 'past'], ['move', '', 'execute', 2, 'past'], ['collect', '', 'execute', 2, 'past'], ['sort', '', 'execute', 2, 'past'],
  ['shelve', '', 'execute', 2, 'past'], ['order', '', 'execute', 2, 'past and gerund'], ['replace', '', 'fix', 3, 'past and gerund'],
  ['install', '', 'execute', 2, 'past and gerund'],
  // Money.
  ['reconcile', '', 'finance', 3], ['obligate', '', 'finance', 3], ['deobligate', '', 'finance', 3], ['commit', 'committed', 'finance', 2],
  ['disburse', '', 'finance', 3], ['certify', 'certified', 'finance', 3], ['validate', '', 'finance', 3], ['audit', '', 'finance', 3],
  ['recover', '', 'finance', 3], ['save', '', 'finance', 3], ['budget', '', 'finance', 2], ['fund', '', 'finance', 2],
  ['liquidate', '', 'finance', 3], ['match', '', 'finance', 2], ['post', '', 'finance', 2], ['reprogram', 'reprogrammed', 'finance', 3],
  ['allocate', '', 'finance', 2], ['track', '', 'admin', 2], ['verify', 'verified', 'finance', 3],
  // Finding and fixing.
  ['resolve', '', 'fix', 3], ['correct', '', 'fix', 3], ['fix', '', 'fix', 3], ['repair', '', 'fix', 3], ['restore', '', 'fix', 3],
  ['recoup', '', 'fix', 3], ['eliminate', '', 'fix', 3], ['prevent', '', 'fix', 3], ['troubleshoot', 'troubleshot', 'fix', 3],
  ['identify', 'identified', 'analyze', 3], ['research', '', 'analyze', 2], ['analyze', '', 'analyze', 3], ['assess', '', 'analyze', 3],
  ['review', '', 'analyze', 2], ['investigate', '', 'analyze', 3], ['diagnose', '', 'analyze', 3], ['evaluate', '', 'analyze', 3],
  ['examine', '', 'analyze', 2], ['determine', '', 'analyze', 3], ['forecast', 'forecast', 'analyze', 3], ['recommend', '', 'analyze', 3],
  ['decide', '', 'analyze', 3],
  // Making and improving.
  ['build', 'built', 'build', 3], ['rebuild', 'rebuilt', 'build', 3, 'past and gerund'], ['create', '', 'build', 3], ['design', '', 'build', 3], ['develop', '', 'build', 3],
  ['establish', '', 'build', 3], ['implement', '', 'build', 3], ['launch', '', 'build', 3], ['stand', 'stood', 'build', 2],
  ['automate', '', 'improve', 3], ['streamline', '', 'improve', 3], ['improve', '', 'improve', 3], ['reduce', '', 'improve', 3],
  ['cut', 'cut', 'improve', 3], ['increase', '', 'improve', 3], ['standardize', '', 'improve', 3], ['revamp', 'revamped', 'improve', 3],
  ['modernize', '', 'improve', 3], ['overhaul', '', 'improve', 3], ['simplify', 'simplified', 'improve', 3], ['accelerate', '', 'improve', 3],
  ['update', '', 'improve', 2], ['revise', '', 'improve', 2], ['initiate', '', 'improve', 3], ['pioneer', '', 'improve', 3],
  ['plan', 'planned', 'plan', 3], ['organize', '', 'plan', 2], ['prepare', '', 'plan', 2], ['arrange', '', 'plan', 2],
  // People.
  ['lead', 'led', 'lead', 3], ['supervise', '', 'lead', 3], ['direct', '', 'lead', 3], ['command', '', 'lead', 3],
  ['manage', '', 'lead', 2], ['oversee', 'oversaw', 'lead', 3], ['head', '', 'lead', 3], ['spearhead', '', 'lead', 3],
  ['train', '', 'develop', 3], ['mentor', '', 'develop', 3], ['coach', '', 'develop', 3], ['teach', 'taught', 'develop', 3],
  ['instruct', '', 'develop', 3], ['qualify', 'qualified', 'qualify', 3], ['onboard', '', 'develop', 2],
  ['counsel', 'counseled', 'care', 3], ['advocate', '', 'care', 3], ['sponsor', '', 'care', 3], ['welcome', '', 'care', 2],
  ['care', '', 'care', 2], ['assist', '', 'support', 1], ['help', '', 'support', 1], ['support', '', 'support', 2],
  ['aid', '', 'support', 1], ['participate', '', 'support', 1], ['contribute', '', 'support', 2], ['augment', '', 'support', 2],
  ['volunteer', '', 'serve', 3], ['serve', '', 'serve', 2], ['raise', '', 'serve', 3], ['donate', '', 'serve', 2],
  // Talking and writing.
  ['brief', '', 'communicate', 3], ['present', '', 'communicate', 3], ['write', 'wrote', 'communicate', 3], ['draft', '', 'communicate', 3],
  ['author', '', 'communicate', 3], ['edit', '', 'communicate', 2], ['publish', '', 'communicate', 3], ['report', '', 'communicate', 2],
  ['document', '', 'communicate', 2], ['notify', 'notified', 'communicate', 2], ['explain', '', 'communicate', 2], ['translate', '', 'communicate', 2],
  ['negotiate', '', 'communicate', 3], ['liaise', '', 'communicate', 2], ['represent', '', 'communicate', 2],
  // Earning and learning.
  ['earn', '', 'qualify', 3], ['attain', '', 'qualify', 3], ['pass', '', 'qualify', 2], ['score', '', 'qualify', 3],
  ['graduate', '', 'learn', 3], ['study', 'studied', 'learn', 2], ['learn', '', 'learn', 2], ['attend', '', 'learn', 1],
  ['enroll', 'enrolled', 'learn', 2], ['shoot', 'shot', 'qualify', 2], ['hike', '', 'execute', 2],
  // Keeping things running.
  ['maintain', '', 'maintain', 2], ['monitor', '', 'maintain', 2], ['sustain', '', 'maintain', 2],
  ['secure', '', 'maintain', 2], ['protect', '', 'maintain', 2], ['safeguard', '', 'maintain', 2], ['prioritize', '', 'plan', 2],
  ['file', '', 'admin', 2], ['record', '', 'admin', 2], ['log', 'logged', 'admin', 1], ['enter', '', 'admin', 1], ['input', 'input', 'admin', 1],
  ['compile', '', 'admin', 2], ['consolidate', '', 'admin', 2], ['route', '', 'admin', 2], ['work', '', 'support', 1],
  ['attempt', '', 'support', 1], ['try', 'tried', 'support', 1],
  // Irregular pasts a Marine is likely to type, so "Drove in the convoy" reads as the verb it is.
  ['drive', 'drove', 'execute', 2], ['ride', 'rode', 'execute', 2], ['fly', 'flew', 'execute', 2], ['go', 'went', 'execute', 1],
  ['give', 'gave', 'communicate', 2], ['take', 'took', 'execute', 2], ['make', 'made', 'build', 2], ['keep', 'kept', 'maintain', 2],
  ['hold', 'held', 'maintain', 2], ['sell', 'sold', 'execute', 2], ['buy', 'bought', 'finance', 2], ['bring', 'brought', 'execute', 2],
  ['send', 'sent', 'execute', 2], ['spend', 'spent', 'execute', 1], ['win', 'won', 'qualify', 3], ['meet', 'met', 'execute', 2],
  ['set', 'set', 'execute', 2], ['put', 'put', 'execute', 1], ['find', 'found', 'analyze', 3], ['pay', 'paid', 'finance', 2],
  ['speak', 'spoke', 'communicate', 2], ['tell', 'told', 'communicate', 1], ['get', 'got', 'execute', 1], ['begin', 'began', 'execute', 1],
  ['become', 'became', 'qualify', 2], ['choose', 'chose', 'analyze', 2], ['swim', 'swam', 'qualify', 2], ['lead', 'led', 'lead', 3],
  ['license', '', 'develop', 3], ['turn', '', 'execute', 2], ['load', '', 'execute', 2], ['unload', '', 'execute', 2], ['dispatch', '', 'execute', 2],
  ['guard', '', 'maintain', 2], ['patrol', 'patrolled', 'execute', 2], ['navigate', '', 'execute', 2], ['fire', '', 'execute', 2],
  ['break', 'broke', 'execute', 2, 'past'], ['catch', 'caught', 'execute', 2, 'past'], ['hang', 'hung', 'execute', 2, 'past'],
  ['throw', 'threw', 'execute', 2, 'past'], ['rise', 'rose', 'improve', 2, 'past'], ['fight', 'fought', 'execute', 2, 'past'],
  ['dig', 'dug', 'execute', 2, 'past'], ['sweep', 'swept', 'execute', 2, 'past'], ['weave', 'wove', 'execute', 2, 'past'],
  ['seek', 'sought', 'execute', 2, 'past'],
];

/** The regular past of a verb: "reconcile" → "reconciled", "verify" → "verified", "process" → "processed". */
export function regularPast(lemma: string): string {
  if (lemma.endsWith('e')) return `${lemma}d`;
  if (/[^aeiou]y$/.test(lemma)) return `${lemma.slice(0, -1)}ied`;
  return `${lemma}ed`;
}

const DOUBLED_GERUND: Record<string, string> = { begin: 'beginning', input: 'inputting' };

function gerund(lemma: string, past: string): string {
  if (DOUBLED_GERUND[lemma]) return DOUBLED_GERUND[lemma];
  if (lemma.endsWith('ie')) return `${lemma.slice(0, -2)}ying`;
  if (lemma.endsWith('ee')) return `${lemma}ing`;
  if (lemma.endsWith('e')) return `${lemma.slice(0, -1)}ing`;
  // A doubled consonant in the past doubles in the gerund too: "planned" / "planning", "submitted" / "submitting".
  const last = lemma.at(-1)!;
  if (past === `${lemma}${last}ed`) return `${lemma}${last}ing`;
  // One syllable ending in one vowel and one consonant doubles it, whatever the past: "cut" / "cutting", "ran" / "running".
  if (/^[^aeiouy]*[aeiou][^aeiouwxy]$/.test(lemma)) return `${lemma}${last}ing`;
  return `${lemma}ing`;
}

/** The "-ing" form a result clause takes after the sentence it follows: "cut the review" becomes "cutting the review". */
export const gerundOf = (entry: VerbEntry) => gerund(entry.lemma, entry.past);

const third = (lemma: string) => (/(s|sh|ch|x|z|o)$/.test(lemma) ? `${lemma}es` : /[^aeiou]y$/.test(lemma) ? `${lemma.slice(0, -1)}ies` : `${lemma}s`);

/** Every form of every verb, keyed by the form: "reconciling", "reconciles", "reconcile" and "reconciled" all find reconcile. */
export const VERB_FORMS = new Map<string, { entry: VerbEntry; form: 'past' | 'base' | 'third' | 'gerund' }>();
export const VERB_BY_LEMMA = new Map<string, VerbEntry>();
for (const [lemma, irregular, kind, strength, read = 'all'] of VERBS) {
  if (VERB_BY_LEMMA.has(lemma)) continue;
  const past = irregular || regularPast(lemma);
  const entry: VerbEntry = { lemma, past, kind, strength };
  VERB_BY_LEMMA.set(lemma, entry);
  const forms: Array<[string, 'past' | 'base' | 'third' | 'gerund']> = [[past, 'past'], [lemma, 'base'], [third(lemma), 'third'], [gerund(lemma, past), 'gerund']];
  const kept = read === 'all' ? forms : forms.filter(([, f]) => f === 'past' || (read === 'past and gerund' && f === 'gerund'));
  for (const [form, kindOf] of kept) if (!VERB_FORMS.has(form)) VERB_FORMS.set(form, { entry, form: kindOf });
}

/**
 * Words that open a title as a noun, not a verb: "Brief to the CO", "Review of FY26 obligations". The verb a plain
 * statement of that work takes, so the sentence still starts with what was done.
 */
export const NOMINAL_OPENERS: Record<string, string> = {
  brief: 'Delivered', briefing: 'Delivered', presentation: 'Delivered', class: 'Taught', lecture: 'Delivered',
  review: 'Conducted', audit: 'Conducted', inspection: 'Conducted', inventory: 'Conducted', analysis: 'Completed', assessment: 'Completed',
  training: 'Conducted', report: 'Prepared', plan: 'Prepared', study: 'Completed', survey: 'Conducted', drill: 'Conducted',
};

/**
 * Words that end in "-ed" and are not a past tense ("Speed drills", "Need for", "Shred day"), so a title that opens
 * with one is not read as a verb, and a bullet that opens with one does not open with what was done.
 */
export const NOT_VERBS = new Set([
  'need', 'needs', 'speed', 'seed', 'feed', 'weed', 'heed', 'deed', 'reed', 'creed', 'greed', 'breed', 'bleed', 'exceed', 'proceed',
  'succeed', 'hundred', 'embed', 'shed', 'shred', 'bed', 'red', 'sled', 'fled', 'sped', 'wed', 'bred', 'kindred', 'infrared',
  'steed', 'med', 'ted', 'fred', 'ned',
]);

/** A noun-phrase opener: the first word reads as a noun when a preposition or "and" follows it. */
export const NOUN_FOLLOWERS = new Set(['of', 'for', 'on', 'to', 'with', 'at', 'from', 'about', 'regarding', 'and', 'session', 'sessions', 'brief', 'report', 'plan', 'class', 'course']);

/** Openers that hide who did the work. The suggestion names the stronger statement, which only the Marine can make. */
export const WEAK_OPENERS: Array<{ pattern: RegExp; label: string; advice: string }> = [
  { pattern: /^(?:was\s+)?responsible\s+for\b/i, label: '“Responsible for”', advice: 'Say what you did with it: “Processed 40 MIPRs”, not “Responsible for MIPRs”.' },
  { pattern: /^helped(?:\s+to)?\b/i, label: '“Helped”', advice: 'Name your share: “Reconciled 14 of the 30 ULOs”, not “Helped reconcile ULOs”.' },
  { pattern: /^assisted(?:\s+(?:with|in))?\b/i, label: '“Assisted”', advice: 'Say what you did yourself, and how much of it.' },
  { pattern: /^participated\s+in\b/i, label: '“Participated in”', advice: 'Say what your part was and what came of it.' },
  { pattern: /^worked\s+(?:on|with)\b/i, label: '“Worked on”', advice: 'Start with what you finished, not what you worked on.' },
  { pattern: /^(?:was\s+)?involved\s+in\b/i, label: '“Involved in”', advice: 'Say what you did, not that you were there.' },
  { pattern: /^(?:was\s+)?tasked\s+with\b/i, label: '“Tasked with”', advice: 'Being tasked is not the result. Say what you delivered.' },
  { pattern: /^(?:attempted|tried)\s+to\b/i, label: '“Tried to”', advice: 'Record what was done, or what you learned and changed.' },
  { pattern: /^handled\b/i, label: '“Handled”', advice: 'A precise verb reads stronger: processed, resolved, cleared, reconciled.' },
];

/** Words that pad without adding a fact. Removing them never changes a claim. */
export const FILLER: Array<[RegExp, string]> = [
  [/\b(?:successfully|effectively|efficiently|basically|actually|really|truly|very)\s+/gi, ''],
  [/\bin order to\b/gi, 'to'],
  [/\ba total of\s+/gi, ''],
  [/\bwas able to\s+/gi, ''],
  [/\bfor the purpose of\b/gi, 'to'],
  [/\bon a (daily|weekly|monthly|quarterly) basis\b/gi, '$1'],
  [/\bprior to\b/gi, 'before'],
  [/\bin excess of\b/gi, 'over'],
  [/\bwith regard to\b/gi, 'on'],
  [/\bas well as\b/gi, 'and'],
  [/\butilized\b/gi, 'used'],
  [/\butilizing\b/gi, 'using'],
];

/** Words that stand in for a number. Flagged, never rewritten: only the Marine knows the count. */
export const VAGUE = /\b(several|many|numerous|various|multiple|countless|a lot of|lots of|a number of|a few|some)\b/i;

/** "was completed", "were reconciled by": the doer is missing. */
export const PASSIVE = /\b(?:was|were|been|being|is|are)\s+(?!able\b)[a-z]+(?:ed|en|wn|ung|ought)\b/i;

/** The Marine as "I", not the "I" of a command: "I MEF", "I MHG", "I Marine Expeditionary Force". */
export const FIRST_I = String.raw`\bI\b(?!\s+(?:MEF|MHG|MIG|MSB|Marine Expeditionary Force)\b)`;
/** What is numbered in Roman: "Phase I", "Level I-B". With its capital, the "I" after it is never the Marine. */
export const NUMBERED = ['Phase', 'Level', 'Tier', 'Part', 'Class', 'Stage', 'Block', 'Annex', 'Appendix', 'Volume', 'Book', 'Chapter', 'Echelon', 'Type', 'Mod', 'Course', 'Section', 'Spiral', 'Title'];
export const NOT_AFTER_NUMBERED = String.raw`(?<!\b(?:${NUMBERED.join('|')})\s)`;
/** "A tracker of mine", "the design was mine": the Marine's own. "Mine detection" and "1 mine" are the thing in the ground. */
export const FIRST_MINE = String.raw`\b(?:of|is|are|was|were)\s+mine\b(?=\s*(?:$|[^\w\s-])|\s+(?:for|in|on|at|to|by|from|with|and|but|that|which|as)\b)`;
/** First person, which evaluation writing leaves out. */
export const FIRST_PERSON = new RegExp(String.raw`${FIRST_I}|${FIRST_MINE}|\b(?:me|my|we|our|us|myself)\b`);

/** People a Marine leads, trains or looks after. A count of them is a leadership measure, not a quantity of work. */
export const PEOPLE_UNIT = /^(?:marines?|personnel|students?|members?|subordinates?|juniors?|junior marines?|nco'?s|ncos|snco'?s|sncos|sailors?|soldiers?|airmen|people|persons|staff|recruits?|candidates?|trainees?|mentees?|lance corporals?|privates?|corporals?)$/i;

/** Distance, points and percentages measure an effort; "processed 10 km" says nothing. */
export const MEASURE_UNIT = /^(?:km|kms|kilomet(?:er|re)s?|mi|miles?|met(?:er|re)s?|yards?|yds?|points?|pts|%.*|percent)$/i;

/**
 * A month by its name or its usual short form, as a whole word: "Mar", "MAR" and "March", never the start of "Marines".
 * "May" and "Sep" are also a verb and a Marine's "separation", so they count as months only beside a year or after
 * "on", "by", "of" and the like (MAY_SEP).
 */
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sept(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\.?`;
const MAY_SEP = String.raw`(?:may|sep)(?![a-z])\.?`;
const DAY = String.raw`(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?`;
const YEAR = String.raw`(?:19|20)\d{2}`;
/**
 * Words that end in "s" and are no plural noun ("as planned", "is in use", "across the MEF"), so a date before them
 * is still a date. A word that ends in "ss" ("process", "less") is not one either.
 */
const NOT_PLURAL = String.raw`(?:as|is|was|has|its|this|thus|plus|us|his|yes|does|unless|always|perhaps|whereas|besides|towards|afterwards|sometimes|status|bonus|focus|basis)`;
/** Not when a plural noun follows: "in Oct 20 vehicles passed" counts 20 vehicles; "on 12 March, approved" is a date. */
const NOT_A_COUNT = String.raw`(?!\s+(?:[a-z]+\s+)?(?!${NOT_PLURAL}\b)[a-z]*[a-rt-z]s\b)`;
/**
 * A year after a month, written out or short: "12 March 2026", "12 MAR 26", "12MAR26", "12-Mar-2026". A short year
 * takes no comma and no plural noun after it, so "on 12 June, 30 Marines qualified" keeps its count.
 */
const AND_YEAR = String.raw`(?:[-\s,]{0,2}${YEAR}|[-\s]?'?\d{2}${NOT_A_COUNT})`;
const ON = String.raw`(?:on|by|of|since|until|through|from|in|the)`;
/** Before "May" or "Sep" as a day's month: "on 4 May", never "the 12 SEP packages". */
const ON_DAY = String.raw`(?:on|by|since|until|through)`;

/**
 * Words a number names a thing after: "MOS 3451", "Bldg 601", "NAVMC 10835", "Form 1149". The ledger of figures reads
 * the same list (ledger.ts) and takes every number after one of them for a name. An outcome is read a little wider:
 * after a designator a number is a name whatever follows, after an everyday word it can still count something
 * (ALWAYS_A_NAME and COUNTS_SOMETHING below).
 */
export const NAMED_BY_NUMBER = 'fy|cy|mos|pmos|bmos|nmos|fmos|bldg|building|room|rm|section|para|paragraph|phase|class|series|group|order|mco|navmc|secnavinst|form|appendix|chapter|enclosure|encl|annex|tab|line|lot|number|page|step|item|version|maradmin|almar';
/**
 * The designators of that list. Nobody counts after one, so its number is a name whatever follows: "MOS 3451 Marines",
 * "NAVMC 10835 packages", "Bldg 601 for inspections". The rest are everyday words too ("the order 12 days early").
 */
const ALWAYS_A_NAME = new Set('fy|cy|mos|pmos|bmos|nmos|fmos|bldg|rm|para|encl|mco|navmc|secnavinst|maradmin|almar'.split('|'));
const namedWords = (designator: boolean) => NAMED_BY_NUMBER.split('|').filter((w) => w !== 'number' && ALWAYS_A_NAME.has(w) === designator).join('|');
/** The number of a name, whole: "10835", "1616.1", "123/26", "24-1", "601A". Never the front of one, so no digit is left behind. */
const ITS_NUMBER = String.raw`[a-z]?\d[\d./-]*[a-z]?\b(?![./-]?\d)`;
/** Words that join a name to what it is for, where a count would have its noun: "room 12 for classes", "form 1149 with changes". */
const JOINS = String.raw`(?:for|of|in|on|at|to|by|with|from|and|or|as|per|the|a|an|under|during|before|after)`;
/**
 * After an everyday word the number counts something when a plural noun follows it, with one word between at most that
 * is no joining word ("the order 12 days early", "the order 12 working days early"), or one unit of time ("the form 1
 * day early"), or a percentage ("time per order 40 percent").
 */
const COUNTS_SOMETHING = String.raw`(?:\s+(?:(?!${JOINS}\b)[a-z]+\s+)?(?!${NOT_PLURAL}\b)[a-z]*[a-rt-z]s\b|\s+(?:day|week|month|year|hour|hr|minute|min|second|sec)\b|\s*(?:%|percent\b))`;
/** A rank or a unit an ordinal is part of the name of: "1stSgt", "2ndLt", "3rd MAW", "26th MEU", "2d Bn", "1st Marine Division". */
const RANK = String.raw`(?:sgt|sergeant|lt|lieutenant)`;
const UNIT = String.raw`(?:marine\s+)?(?:maw|meu|meb|mef|mlg|mardiv|marines|bn|battalion|regt|regiment|div|division|wing|group|brigade|squadron|company|co|platoon|plt|squad|battery|btry|fleet|force|district|aircraft|logistics|expeditionary|raider|recon|reconnaissance|lar|ceb|aabn|anglico|radio|intel|intelligence|supply|maint|maintenance|medical|dental|tank|tanks|tracks|light|combat|assault|engineer|landing|law|civil|transportation)`;

/**
 * Dates, fiscal years, quarters and staff sections in an outcome: "on 12 March 2026", "12 MAR 26" (the form Vantage
 * prints), "March 12", "2026-03-12", "FY25-26", "Q3FY26", "the 1st Qtr", "the S-4", "in 2026". They name when or where,
 * not how much, so they are taken out before an outcome is read as measured. A day is 1 to 31; a year is a date beside
 * a month, in a range, or after "in", "during", "since", "through", "until" or "throughout" with no plural noun after
 * it: "fired 2000 rounds", "reduced by 2000" and "mishap-free through 2000 miles" keep their number.
 *
 * The number in a name goes the same way: a thing named by its number ("the NAVMC 10835 package", "Bldg 601", "MOS
 * 3451 Marines"; not "number 1", which is a place taken, and not a count after an everyday word, "the order 12 days
 * early"), and an ordinal joined to a rank or a unit ("the 1stSgt", "3rd MAW"; not "the 1st platoon to qualify" or
 * "1st battalion-wide"). "1st place" and "the 1st attempt" name neither and stay measures.
 */
export const NOT_A_MEASURE = new RegExp([
  String.raw`\b${DAY}[-\s]?(?:of\s+)?${MONTH}${AND_YEAR}?(?!\d)`,
  String.raw`\b${DAY}[-\s]?${MAY_SEP}${AND_YEAR}(?!\d)`,
  String.raw`\b${ON_DAY}\s+${DAY}\s+${MAY_SEP}(?!\d)${NOT_A_COUNT}`,
  String.raw`\b(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)\s+of\s+${MAY_SEP}`,
  String.raw`\b${MAY_SEP}\s+${DAY},?\s+${YEAR}\b`,
  String.raw`\b${MONTH}\s+${DAY}\b${NOT_A_COUNT}(?:,?\s+${YEAR}\b)?`,
  String.raw`\b${ON}\s+${MAY_SEP}\s+${DAY}\b${NOT_A_COUNT}(?:,?\s+${YEAR}\b)?`,
  String.raw`\b(?:${MONTH}|${MAY_SEP})[-\s]+(?:${YEAR}|'\d{2})\b`,
  String.raw`\b${YEAR}-\d{2}-\d{2}\b`,
  String.raw`\b\d{1,2}/\d{1,2}/\d{2,4}\b`,
  String.raw`\b${YEAR}\s*[-/]\s*(?:${YEAR}|\d{2})\b`,
  String.raw`\b(?:Q[1-4]\s?)?[FC]Y\s?\d{2,4}(?:\s*[-/]\s*\d{2,4})?\b`,
  String.raw`\bQ[1-4]\b`,
  String.raw`\b[1-4](?:st|nd|rd|th|d)\s+(?:qtr|quarter)\b`,
  String.raw`\b[SGJN]-\d\b`,
  String.raw`\b(?:${namedWords(true)})\.?\s*${ITS_NUMBER}`,
  String.raw`\b(?:${namedWords(false)})\.?\s*${ITS_NUMBER}(?!${COUNTS_SOMETHING})`,
  String.raw`\b\d{1,3}(?:st|nd|rd|th|d)(?:\s?${RANK}\b|\s+${UNIT}\b(?!-[a-z]))(?!\s+to\b)`,
  String.raw`\b(?:in|during|since|through|until|throughout)\s+(?:(?:early|mid|late)[- ])?${YEAR}(?:\s*[-/]\s*(?:${YEAR}|\d{2}))?\b${NOT_A_COUNT}`,
  String.raw`\b(?:the|its|this|last|next)\s+${YEAR}\b(?=\s+[a-z])${NOT_A_COUNT}`,
].join('|'), 'gi');

/**
 * An outcome that says how much or how well: a number, a percentage, a zero, every one of them, a first, a deadline met.
 * Read after NOT_A_MEASURE is taken out, so "approved by the CO on 12 March" is stated but not measured.
 */
export const MEASURED_RESULT = /(\d|%|\b(?:zero|none|half|halved|doubled|tripled|every|all|each|first|only|record|fastest|ahead of|under budget|on time|before the deadline)\b|\bno (?:errors|discrepancies|findings|defects|returns|rejects|repeats?)\b)/i;

/**
 * A unit, a pay grade or a form written as capitals, a hyphen and its number: "CLB-6", "VMFA-232", "E-7", "DD-1149",
 * "DD-1351-2". Capitals only, so it is read apart from NOT_A_MEASURE, which reads any case. The ledger of figures
 * reads no figure after a hyphen either.
 */
const DESIGNATOR = /\b(?:[A-Z]{2,6}|[EOW])-\d+(?:-\d+)*\b/g;

/** A text without the numbers that name when, where or what: what is left of its digits measures something. */
export const withoutNames = (text: string) => text.replace(DESIGNATOR, ' ').replace(NOT_A_MEASURE, ' ');

/** Whether an outcome is measured, by MEASURED_RESULT once its dates, designators and names are out. */
export const isMeasured = (result: string) => MEASURED_RESULT.test(withoutNames(result));

/**
 * A title that names the billet or duty instead of what was done in it: "Served as the S-4 chief", "Assigned as platoon
 * sergeant", "Acting section chief for 3 months", "Billet: fiscal clerk". The billet itself is described elsewhere (the
 * MROW's billet description on FITREP); input states what was accomplished in it.
 */
export const BILLET_OPENERS = /^(?:(?:was|were)\s+)?(?:served|serving|acted|acting|assigned|appointed|designated|billeted)\s+(?:as|to)\b|^(?:served|acted)\s+(?:\d+\s+\w+\s+)?as\b|^acting\s+(?!on\b|upon\b|in\b)[a-z]|^(?:billet|position|role|duties)\s*:|^(?:primary|collateral)\s+duty\b|^(?:held|filled)\s+the\s+(?:billet|position|role)\b|^performed\s+(?:the\s+)?duties\s+(?:of|as)\b/i;

/** Verbs that describe a standing duty; with no figure and no outcome, the line reads as a billet description. */
export const DUTY_LEMMAS = new Set(['manage', 'oversee', 'supervise', 'maintain']);

/** The broad area each kind of work belongs to on the JEPES lines. FITREP attributes are read in attributes.ts. */
export const AREA_FOR_KIND: Record<VerbKind, 'mission' | 'leadership' | 'character' | 'intellect'> = {
  execute: 'mission', finance: 'mission', fix: 'mission', maintain: 'mission', admin: 'mission', analyze: 'mission',
  build: 'mission', improve: 'mission', plan: 'mission', qualify: 'mission', lead: 'leadership', develop: 'leadership',
  care: 'leadership', communicate: 'leadership', learn: 'intellect', serve: 'character', support: 'mission',
};

/**
 * The kinds of work done to people as their leader: leading them (led, supervised, directed), developing them (trained,
 * taught, mentored, coached) and caring for them (counseled, sponsored). Only these make a count of people "led or
 * trained" (score.ts); people briefed, paid or served are counted and no more is said of them.
 */
export const LEADS_PEOPLE: ReadonlySet<VerbKind> = new Set<VerbKind>(['lead', 'develop', 'care']);

/**
 * Whether the verb says the people an entry counts were served, not led: Marines paid, issued gear or helped with a
 * claim. Only a verb of this lexicon that the Marine wrote says so. One the lexicon does not list ("Tutored 6
 * Marines") says nothing the writer can read, and one the writer supplied for a noun ("Brief to 14 Marines") is not
 * the Marine's: there a count of people is all the words point to.
 */
export const servesPeople = (kind: VerbKind | null | undefined, ownVerb: boolean): boolean => Boolean(ownVerb && kind && AREA_FOR_KIND[kind] === 'mission');

/** Lowercase words kept as written at the start of a clause: acronyms and proper nouns are handled by case already. */
export const KEEP_CASE = /^(?:[A-Z0-9&/-]{2,}s?\b|Marines?\b|I\b|[A-Z][a-z]+\s+[A-Z])/;

/** Connectors that open a result clause; the writer supplies its own, so a typed one is dropped. */
export const RESULT_LEADS = /^(?:resulting in|which resulted in|leading to|which|so that|so|this|that|and)\s+/i;

/**
 * Required annual training, which MCO 1616.1 Appendix E says is not a billet accomplishment. Held back from the input,
 * with the reason shown, rather than dropped silently, when the entry is the Marine meeting the requirement
 * (requiredAnnualTraining).
 */
export const ANNUAL_TRAINING = /\b(?:(?:annual|required|mandatory|annually required)\s+(?:\w+\s+){0,2}training|cyber ?awareness|SAPR|sexual assault prevention|suicide prevention|equal opportunity training|EO training|OPSEC training|anti-?terrorism(?: level| awareness)?|AT level (?:1|I)\b|PII training|ethics training|hazing (?:prevention )?training|records management training|family advocacy training)\b/i;

// The reserve's Annual Training, the two weeks a year a unit trains together, written as a name ("during Annual
// Training", "the Annual Training budget") or as an AT period: duty, not a course. "Annual Training requirements" is a course.
const RESERVE_AT = /\bAnnual Training\b(?!\s+(?:[Rr]equirements?|[Cc]ourses?|[Mm]odules?|[Cc]ertifications?))|\bAT (?:period|exercise|orders|budget|site|plan|movement)\b/g;
// Training delivered, run or tracked for others, or a duty held for it: billet work, which is what Appendix E asks for.
const TRAINING_WORK = new RegExp([
  String.raw`\b(?:instruct(?:ed|ing)|taught|teach(?:ing)?|deliver(?:ed|ing)|conduct(?:ed|ing)|facilitat(?:ed|ing)|led|lead(?:ing)?|coordinat(?:ed|ing)|organi[sz](?:ed|ing)|plann(?:ed|ing)|schedul(?:ed|ing)|track(?:ed|ing)|manag(?:ed|ing)|administer(?:ed|ing)|brief(?:ed|ing)|develop(?:ed|ing)|buil[td]|design(?:ed|ing)|ran|host(?:ed|ing)|supervis(?:ed|ing)|oversaw)\b`,
  String.raw`\b(?:advocate|officer|representative|coordinator|instructor|trainer|NCOIC|OIC|program manager)s?\b`,
  String.raw`\b\d[\d,]*\s+(?:Marines|Sailors|personnel|members|students|attendees|participants)\b|\b(?:all|every)\s+(?:\d+\s+)?Marines?\b`,
].join('|'), 'i');

/**
 * The required annual training an entry says the Marine completed, or null. Only meeting the requirement is held
 * back: running the unit's Annual Training, teaching or tracking a course for others, or serving as its advocate or
 * officer is billet work, and stays in the input.
 */
export function requiredAnnualTraining(text: string): string | null {
  const plain = text.replace(RESERVE_AT, ' ');
  const found = ANNUAL_TRAINING.exec(plain);
  return found && !TRAINING_WORK.test(plain) ? found[0] : null;
}

/** Praise adverbs: they rate the work rather than state it. Removed like other filler; the claim is unchanged. */
export const PRAISE_ADVERBS = /\b(?:tirelessly|diligently|expertly|flawlessly|meticulously|skillfully|masterfully|superbly|brilliantly|selflessly|enthusiastically|exceptionally|outstandingly|admirably|impeccably|seamlessly)\s+/gi;

/** Superlatives and ratings of the Marine. FITREP Section C is to be "void of superlatives"; input states results. */
export const SUPERLATIVE = /\b(outstanding|exceptional|superb|superior|phenomenal|unparalleled|unmatched|incredible|amazing|extraordinary|stellar|top-notch|world-class|best-in-class|flawless|impeccable|unrivaled|second to none)\b/i;

/** Phrases board readers discount (Marine Corps Gazette, 2019 and 2020). */
export const CLICHE = /\b(valued asset|asset to (?:the|this|his|her) (?:unit|section|command|team)|team player|self-starter|self starter|minimal supervision|hard[- ]charger|go-to (?:marine|person)|consummate professional|above and beyond|promote with (?:his |her )?peers|true professional)\b/i;

/**
 * "May" the verb, not the month: in lower case (a month is "May"), and never before a number ("may 31 deadline met"),
 * after "by" or "on" and a day ("by 31 may"), or closing a phrase after "in" ("paid in may"), as a title typed in
 * capitals reads once it is set in sentence case. "The other 12 may clear next month" is the verb.
 */
const MAY_VERB = new RegExp(String.raw`(?<!\b${ON_DAY}\s+${DAY}\s+)\bmay\b(?!\s+\d)(?!(?<=\b${ON}\s+may)\s*(?:$|[^\w\s]))`);
const SPECULATIVE = /\b(?:will|would|could|should|might|expected to|projected to|anticipated|potential(?:ly)?|is set to|poised to)\b/i;
/** Impact that has not happened. Section C lists results, not "potential impact". */
export const isPrediction = (text: string) => SPECULATIVE.test(text) || MAY_VERB.test(text);

/** The reporting senior's judgments: rankings, promotion and assignment recommendations. Input states what was done. */
export const RS_JUDGMENT = /(#\s?\d+\s+of\s+\d+|\b(?:top|number one|no\. 1)\s+(?:marine|nco|lcpl|cpl)\b|\bpromote (?:now|ahead|immediately|with)\b|\brecommend(?:ed)? for (?:promotion|meritorious|command|selection)\b|\bmust promote\b|\bmy (?:best|top)\b)/i;

/**
 * Acronyms spelled out on their first use, as MCO 1616.1's own examples do ("Position Safety Officer (PSO)"). Only
 * expansions that are standard; an acronym not listed is left as written. This is the one table: the narrative, the
 * record's bullet, the résumé and the package all spell out from it. LOA is not in it, since in finance it is a line of
 * accounting and on an award a letter of appreciation.
 */
export const GLOSSARY: Record<string, { one: string; many?: string; the?: boolean }> = {
  ULO: { one: 'unliquidated obligation', many: 'unliquidated obligations' },
  UMT: { one: 'unmatched transaction', many: 'unmatched transactions' },
  UDO: { one: 'undelivered order', many: 'undelivered orders' },
  MIPR: { one: 'military interdepartmental purchase request', many: 'military interdepartmental purchase requests' },
  DAI: { one: 'Defense Agencies Initiative', the: true },
  SABRS: { one: 'Standard Accounting, Budgeting and Reporting System', the: true },
  DTS: { one: 'Defense Travel System', the: true },
  'GCSS-MC': { one: 'Global Combat Support System-Marine Corps', the: true },
  PME: { one: 'professional military education' },
  MCMAP: { one: 'Marine Corps Martial Arts Program' },
  PFT: { one: 'physical fitness test' },
  CFT: { one: 'combat fitness test' },
  NCO: { one: 'noncommissioned officer', many: 'noncommissioned officers' },
  SNCO: { one: 'staff noncommissioned officer', many: 'staff noncommissioned officers' },
  DEP: { one: 'Distance Education Program' },
};

/** Work not finished yet: not an accomplishment until it is done. */
export const IN_PROGRESS = /^(?:working (?:on|towards?)|studying for|preparing for|trying to|attempting to|planning to|going to|currently (?:enrolled|working|studying)|in progress)\b|\bin progress\b/i;

/** What "my" points at when it is the Marine's own, which keeps the possessive out rather than turning it into "the". */
export const PERSONAL_NOUNS = /^(?:(?:associate'?s?|bachelor'?s?|master'?s?)\s+)?(?:degree|license|licence|belt|qualification|certification|certificate|gpa|pft|cft|rifle|score|course|education|class|own|first|promotion|meritorious|award|reenlistment)\b/i;

/** An award for an earlier period, which MCO 1616.1 Appendix E says is not a billet accomplishment. */
export const PRIOR_AWARD = /\b(?:award(?:ed)?|medal|certificate of commendation|letter of (?:appreciation|commendation)|LOA|NAM|commendation)\b.*\b(?:last year'?s?|previous|prior|preceding|earlier)\s+(?:deployment|period|year|tour|reporting period|command)\b/i;

/** Acronyms kept in capitals when a title written in all capitals is set in sentence case. */
export const ACRONYMS = new Set([
  ...Object.keys(GLOSSARY), 'MOS', 'JEPES', 'FITREP', 'USMC', 'MCO', 'MARADMIN', 'CO', 'XO', 'IG', 'DLA', 'IAPS', 'MOL', 'MCTIMS', 'PMCS', 'MTVR',
  'JLTV', 'HMMWV', 'ITX', 'CFT', 'PFT', 'SAPR', 'OPSEC', 'PII', 'BRS', 'TSP', 'EAS', 'SNM', 'MRO', 'RS', 'RO', 'FLS', 'SER', 'NCOIC', 'SNCOIC', 'OIC',
  'S-1', 'S-2', 'S-3', 'S-4', 'S-6', 'G-1', 'G-3', 'G-4', 'G-6', 'G-8', 'HQ', 'HQMC', 'MEF', 'MEU', 'MLG', 'MAW', 'DIV', 'BN', 'CMC', 'DOD', 'DON', 'IT',
  'OCMT', 'ODO', 'UDO', 'NULO', 'DOU', 'GTCC', 'DFAS', 'CAC', 'PCS', 'TAD', 'TDY', 'LES', 'BAH', 'BAS', 'LOA', 'ADVANA', 'MHG', 'MIG', 'MSB',
]);

/** Number words a bullet writes as numerals ("twelve MIPRs" → "12 MIPRs"). "zero" stays: it reads as the point. */
export const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};

// What opens a list item: dashes and bullets, "1.", "(1)", "a)", "iv.", "o". Read by the edited text, which takes a
// marker off a line, and by the figures list, which does not count the number in one.
export const LIST_ITEM = String.raw`\(?(?:\d{1,2}|[A-Za-z]|[ivxIVX]{2,4})[.)]`;
export const LIST_MARKER = String.raw`(?:[-•*+>]+[ \t]*|(?:${LIST_ITEM}|o)[ \t]+)`;
export const LEADING_MARKER = new RegExp(`^[ \\t]*${LIST_MARKER}`);
