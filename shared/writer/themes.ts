import { formatNumber } from '../metrics.ts';
import { unitIdentity, type Fact } from './facts.ts';
import { figuresIn, statesFigure } from './ledger.ts';
import { finish, groupOutcome, sentenceFor, sentenceForGroup, shortDollars, type Density, type Group, type Track } from './realize.ts';

/**
 * Themes (docs/product/REDESIGN_PLAN.md, part 3): different work that served one result, said as one statement.
 * The writer compiles only the same work (the same verb on the same unit). A theme joins what that leaves apart: work
 * of different kinds on the same kind of thing ("researched, corrected and reconciled ULOs"), entries of different
 * work that state the same outcome, or whatever statements of one area the Marine puts together.
 *
 * Nothing is joined until the Marine says so. The record offers themes; the Marine takes one, takes a statement out
 * of it, adds one to it, or puts it back apart. What a theme stands in place of is shown with it.
 *
 * A theme keeps every figure its statements give. Each part keeps its own clause, with its count, dollars and system,
 * in the order the work began. The statement closes on one outcome: the one its last part to state an outcome gives,
 * since what came of the work as a whole is what came at its end. That outcome stays with its part, so it is never
 * said of work that began after it. A total says it as it does on its own: of all its entries only when every one
 * states it, otherwise with the entries it is true of ("reconciled 50, including 30: cleared the aged backlog"). An
 * earlier outcome is left out, and named as left out, unless it carries a figure of its own; then it stays with its part.
 */
export interface ThemePart {
  /** The statement's own key: the total's, or the entry's. */
  key: string;
  group: Group | null;
  fact: Fact | null;
  members: Fact[];
  verb: string;
}

export interface Theme {
  /** The key of its sentence: named for the first entry the Marine put in it, so adding to it keeps what was kept. */
  key: string;
  /** Its parts, each named by one of its entries, in the order they were put together: what the choices keep. */
  spec: string;
  area: string;
  reason: string;
  /** In the order the work began: each by its date, a total by its first entry's. */
  parts: ThemePart[];
  /** The entry that names each part in `spec`, by the part's key. */
  named: Map<string, string>;
  members: Fact[];
  /** The part whose outcome closes the statement, when any part states one. */
  closing: ThemePart | null;
  /** Outcomes its parts give that the statement leaves out. */
  unsaid: string[];
}

/** What joins the entries of a grouping in the choices and the query: no entry's id holds one, and a query string carries it as it is. */
export const THEME_SEP = '~';
export const BY_HAND = 'Grouped by you';
export const themeKey = (spec: string) => `theme:${spec.split(THEME_SEP)[0]}`;

const said = (v: string | null) => (v || '').toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').trim();
/** FNV-1a, 32 bits, as hex: a short, stable name for an outcome's words. Not a security measure. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
const earliest = (p: ThemePart) => p.members.map((m) => m.date || '').filter(Boolean).sort()[0] || '';
const inOrder = (parts: ThemePart[]) => [...parts].sort((a, b) => earliest(a).localeCompare(earliest(b)));
/** What a part says came of its work, as its own sentence says it. */
const outcomeOf = (p: ThemePart): string | null => (p.group ? groupOutcome(p.group)?.result ?? null : p.fact!.result);
/** Whether every entry of a part states its outcome. Only then is the outcome said of the whole part. */
const ofEvery = (p: ThemePart) => p.members.every((m) => said(m.result) === said(outcomeOf(p)));

/** Every statement a theme can take: a compiled total, or an entry that opens with what was done. */
export function partsOf(facts: readonly Fact[], groups: readonly Group[]): ThemePart[] {
  const grouped = new Set(groups.flatMap((g) => g.members.map((m) => m.key)));
  return [
    ...groups.filter((g) => g.members[0].verb).map((g) => ({ key: g.key, group: g, fact: null, members: g.members, verb: g.members[0].verb!.lemma })),
    ...facts.filter((f) => !grouped.has(f.key) && f.verb && f.opener).map((f) => ({ key: f.key, group: null, fact: f, members: [f], verb: f.verb!.lemma })),
  ];
}

function build(named: Array<{ part: ThemePart; id: string }>, reason: string): Theme | null {
  if (named.length < 2) return null;
  const parts = inOrder(named.map((n) => n.part));
  const closing = parts.filter((p) => outcomeOf(p)).at(-1) ?? null;
  const kept = said(closing ? outcomeOf(closing) : null);
  const unsaid = [...new Set(parts.filter((p) => p !== closing).map(outcomeOf).filter((r): r is string => Boolean(r) && said(r) !== kept && !statesFigure(r!)))];
  const spec = named.map((n) => n.id).join(THEME_SEP);
  return { key: themeKey(spec), spec, area: parts[0].members[0].area, reason, parts, named: new Map(named.map((n) => [n.part.key, n.id])), members: parts.flatMap((p) => p.members), closing, unsaid };
}

/**
 * The themes a record offers, each over two or more statements of different work in one area: work on the same kind of
 * thing, or work that states the same outcome. The same work is one total already, so it is never an offer.
 */
export function proposeThemes(parts: readonly ThemePart[]): Theme[] {
  const out: Theme[] = [];
  const offer = (reason: string, of: ThemePart[]) => {
    if (of.length < 2 || new Set(of.map((p) => p.verb)).size < 2) return;
    const t = build(inOrder(of).map((part) => ({ part, id: part.members[0].key })), reason);
    if (t) out.push(t);
  };
  const sets = (keyOf: (p: ThemePart) => string | null) => {
    const by = new Map<string, ThemePart[]>();
    for (const p of parts) { const k = keyOf(p); if (k) by.set(k, [...(by.get(k) || []), p]); }
    return [...by.values()];
  };
  // The same kind of thing, worked on in different ways. Hours and measures name no thing: "hours" joins nothing.
  const things = sets((p) => { const q = p.members[0].quantity; return q && (q.kind === 'item' || q.kind === 'people') ? `${p.members[0].area}:u:${unitIdentity(q.unit)}` : null; });
  for (const of of things) { const q = of[0].members[0].quantity!; offer(`Different work ${q.kind === 'people' ? 'with' : 'on'} ${q.unit}`, of); }
  // One outcome, stated by statements of different work.
  const outcomes = sets((p) => { const r = new Set(p.members.map((m) => said(m.result))); return r.size === 1 && [...r][0] ? `${p.members[0].area}:r:${fnv([...r][0])}` : null; });
  for (const of of outcomes) offer('Different work with the same outcome', of);
  // A theme the first rule already offers, statement for statement, is not offered twice.
  const seen = new Set<string>();
  return out.filter((t) => { const id = t.parts.map((p) => p.key).sort().join('\u0001'); if (seen.has(id)) return false; seen.add(id); return true; });
}

/**
 * A grouping the Marine keeps, read against the record as it is now. Each entry it names brings the statement that
 * speaks for it, a total whole. An entry no longer in the record, one whose statement cannot open a clause, and one of
 * another area than the first are passed over; fewer than two statements is no theme.
 */
export function themeOf(spec: string, parts: readonly ThemePart[], reason = BY_HAND): Theme | null {
  const named: Array<{ part: ThemePart; id: string }> = [];
  for (const id of spec.split(THEME_SEP)) {
    const part = parts.find((p) => p.members.some((m) => m.key === id));
    if (!part || named.some((n) => n.part === part)) continue;
    if (named.length && part.members[0].area !== named[0].part.members[0].area) continue;
    named.push({ part, id });
  }
  return build(named, reason);
}

const bare = (f: Fact): Fact => ({ ...f, result: null, strongResult: false });
const lower = (c: string) => (/^[A-Z][a-z]/.test(c) ? `${c.charAt(0).toLowerCase()}${c.slice(1)}` : c);

/**
 * A part as a clause of the theme. Bare: what was done, with its count, dollars and system. Own: as it reads on its
 * own, outcome and all. Closing: with its outcome said of all of it, as the statement's last word; only for a part
 * whose every entry states that outcome (`ofEvery`), since a theme never says of an entry what the entry does not.
 */
function clauseOf(p: ThemePart, mode: 'bare' | 'own' | 'closing', density: Density, seed: number, track: Track): string {
  let text: string;
  if (p.group) {
    const members = mode === 'bare' ? p.group.members.map(bare) : mode === 'closing' ? p.group.members.map((m) => ({ ...m, result: outcomeOf(p) })) : p.group.members;
    text = sentenceForGroup({ ...p.group, members }, density, seed, track);
  } else text = sentenceFor(mode === 'bare' ? bare(p.fact!) : p.fact!, density, seed, track);
  return text.replace(/[.!?]+$/, '');
}

/** What a part reads as on its own, outcome and all: what the theme stands in place of. */
export const partSentence = (p: ThemePart, seed: number, track: Track) => (p.group ? sentenceForGroup(p.group, 'full', seed, track) : sentenceFor(p.fact!, 'full', seed, track));

/** The words a count may be followed by once its unit is left unsaid: "corrected 9 in SABRS", "reconciled 50 totaling $48,250". */
const AFTER_COUNT = /^(?:$|[,;]|\s\(|\s(?:in|for|on|at|from|with|to|during|across|through|within|under|over|by|before|after|ahead|totaling|worth|covering|valued|obligating)\b)/;

/** What a part counts, as it wrote it: "ULOs". */
const unitOf = (p: ThemePart) => (p.group ? p.group.unit : p.fact!.quantity?.unit) ?? null;

/**
 * A clause without its unit, when the part before it counted the same one in the same words: the unit is said once and
 * carried, "Researched 12 ULOs in DAI, corrected 9 in SABRS and reconciled 50 totaling $48,250". Only where the count
 * is the clause's only one and what follows it still reads; anything else keeps the unit.
 */
function withoutUnit(clause: string, p: ThemePart, before: ThemePart): string {
  const unit = unitOf(p);
  if (!unit || unit !== unitOf(before)) return clause;
  const counted = `${formatNumber(p.group ? p.group.n : p.fact!.quantity!.n)} ${unit}`;
  const at = clause.indexOf(counted);
  if (at < 1 || clause[at - 1] !== ' ' || figuresIn(clause).filter((f) => f.kind === 'count').length !== 1) return clause;
  const after = clause.slice(at + counted.length);
  return AFTER_COUNT.test(after) ? `${clause.slice(0, at + counted.length - unit.length - 1)}${after}` : clause;
}

const commas = (c: string) => /,\s/.test(c);
const breaks = (c: string) => /[;:]/.test(c);

/**
 * A theme as one statement: each part's clause, in the order the work began, closing on the one outcome. Parts are
 * set off with commas, or with semicolons once a part carries a comma or a break of its own. An outcome that is a
 * clause of its own ("zero returned for correction") stays with its part in parentheses wherever a semicolon would
 * read as one more part; at the very end of a comma list it follows its semicolon, as it does in a sentence.
 */
export function sentenceForTheme(t: Theme, density: Density, seed: number, track: Track): string {
  const kept = said(t.closing ? outcomeOf(t.closing) : null);
  const modeOf = (p: ThemePart, i: number) => {
    // A total that only some entries state the outcome of keeps the clause it has on its own: "including 14 in DAI: ...".
    if (p === t.closing) return ofEvery(p) ? 'closing' as const : 'own' as const;
    const own = outcomeOf(p);
    if (!own || said(own) === kept || !statesFigure(own)) return 'bare' as const;
    // An outcome two statements give is said once, with the last of them.
    return t.parts.slice(i + 1).some((q) => said(outcomeOf(q)) === said(own)) ? 'bare' as const : 'own' as const;
  };
  const last = t.parts.length - 1;
  const shape = (c: string, i: number) => (i === 0 ? c : lower(withoutUnit(c, t.parts[i], t.parts[i - 1])));
  // Each part: what was done, and its outcome apart when it joins as a clause of its own ("…; all cleared").
  const read = t.parts.map((p, i) => {
    const plain = clauseOf(p, 'bare', density, seed, track);
    const mode = modeOf(p, i);
    const full = mode === 'bare' ? plain : clauseOf(p, mode, density, seed, track);
    const head = shape(plain, i);
    if (full.startsWith(`${plain}; `)) return { plain: head, text: head, aside: full.slice(plain.length + 2), mode };
    // An outcome that follows what was done leaves that part as it reads bare, unit carried and all.
    return { plain: head, text: full.startsWith(plain) ? `${head}${full.slice(plain.length)}` : shape(full, i), aside: null, mode };
  });
  const clauses = read.map((r, i) => (r.aside && i < last ? `${r.text} (${r.aside})` : r.text));
  // How the parts are set off is judged without the outcome that closes the statement: it follows the last part, which
  // either states that outcome or states none. A last part that says its outcome of some of its entries is judged
  // whole, as any part with a break of its own is.
  const inner = [...clauses.slice(0, last), read[last].mode === 'own' ? clauses[last] : read[last].plain];
  const semis = inner.slice(0, last).some(breaks) || (inner.length > 2 && inner.some((c) => commas(c) || breaks(c)));
  const end = read[last].aside ? (semis ? `${read[last].text} (${read[last].aside})` : `${read[last].text}; ${read[last].aside}`) : clauses[last];
  let list: string;
  if (semis) list = `${clauses.slice(0, last).join('; ')}; and ${end}`;
  else if (inner.length === 2) list = `${clauses[0]}${commas(clauses[0]) ? ',' : ''} and ${end}`;
  else list = `${clauses.slice(0, last).join(', ')} and ${end}`;
  return finish(track === 'fitrep' ? shortDollars(list) : list);
}
