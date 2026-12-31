import { createHash } from 'node:crypto';
import type { AppContext } from '../context.ts';
import { metaGet, metaSet } from '../db/index.ts';
import { now } from '../lib/ids.ts';
import { notify } from './notifications.ts';
import { keptInPart, messageTextIn, namesReader, readMaradmin, type MaradminReading } from '../../shared/maradminText.ts';
import { plural } from '../../shared/metrics.ts';
import type { Maradmin, MaradminDetail, MaradminFacts, MaradminSyncState } from '../../shared/api/misc.ts';

const TAG_RULES: Array<[string, RegExp]> = [
  ['Promotions', /promotion|selection board|selected for/i],
  ['Career', /assignment|retention|reenlist|lateral move|career|billet/i],
  ['Training & PME', /training|course|education|school|seminar|class dates|pme/i],
  ['Awards', /award|medal|decoration|recognition/i],
  ['Reserve', /reserve|smcr|ima|marforres/i],
  ['Pay & Benefits', /bonus|pay|allowance|compensation|travel|benefit/i],
  ['Policy', /policy|guidance|implementation|requirement/i],
  ['Uniforms', /uniform|wear of/i],
  ['Readiness', /readiness|fitness|pft|cft|medical|vaccine/i],
  ['Safety', /safety|hazard|threat|health/i],
  ['Technology', /cyber|information|software|network|artificial intelligence|digital/i],
  ['Logistics', /logistic|supply|equipment|maintenance|fuel/i],
  ['Legal', /legal|law|justice|court|equal opportunity/i],
  ['Operations', /operation|mission|deployment|exercise|force design/i],
  ['Personnel', /manpower|personnel|marine corps total force system/i],
];

function decode(value = ''): string {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);|&#x([\da-f]+);/gi, (entity, dec, hex) => {
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    // Last, or "&amp;lt;" would be decoded twice into "<".
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const field = (item: string, name: string) => decode(item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] || '');

function tagsFor(title: string): string[] {
  const tags = TAG_RULES.filter(([, p]) => p.test(title)).map(([t]) => t);
  if (/cancellation/i.test(title)) tags.unshift('Cancellation');
  return [...new Set(tags.length ? tags : ['General'])].slice(0, 4);
}

function audienceFor(title: string): string[] {
  const a: string[] = [];
  if (/enlisted|sergeant|corporal|marine/i.test(title)) a.push('Enlisted');
  if (/officer|lieutenant|captain|major|colonel|warrant/i.test(title)) a.push('Officers');
  if (/reserve|smcr|ima|marforres/i.test(title)) a.push('Reserve Component');
  if (/civilian/i.test(title)) a.push('Civilians');
  return a.length ? [...new Set(a)] : ['All Marines'];
}

/** What a message is, said from its title alone: only for a message whose text Vantage does not hold (ADR-0068). */
function summaryFor(title: string): string {
  if (/^cancellation of/i.test(title)) return 'Cancels or replaces previously issued Marine Corps guidance.';
  if (/results?/i.test(title)) return 'Publishes official results or selections for the subject identified in this message.';
  if (/solicitation|seeks applications|call for participation|nominations?/i.test(title)) return 'Announces an application, nomination, or participation opportunity; review the source for eligibility and deadlines.';
  if (/promotions?/i.test(title)) return 'Publishes promotion information, projected selections, or effective dates.';
  if (/schedule|class dates|roadshow/i.test(title)) return 'Publishes dates, locations, or planning information for an upcoming event or requirement.';
  if (/guidance|implementation|policy|requirement/i.test(title)) return 'Issues or updates Marine Corps policy and execution guidance.';
  if (/award/i.test(title)) return 'Provides an official award, recognition, or eligibility update.';
  return 'Official Marine Corps administrative message. Open the source to review the complete requirements and points of contact.';
}

/** What the list reads of a message without its text: whom it names, the days it sets, what it cancels or changes. */
export function factsOf(reading: MaradminReading): MaradminFacts {
  const { grades, mos, components, allMarines, dates, cancels, changes } = reading;
  return { grades, mos, components, allMarines, dates: dates.map(({ kind, date }) => ({ kind, date })), cancels, changes };
}

export interface MaradminRecord {
  id: string; number: string; title: string; summary: string; url: string; tags: string[]; audience: string[]; published_at: string; source_hash: string;
  /** The message text, when the feed carried it (ADR-0068). */
  body?: string | null;
}
/** A cancellation notice: numbered in a series of its own, so it is not kept as a message but marks the ones it cancels. */
export interface CancellationNotice { number: string; cancels: string[]; url: string; published_at: string }

const NOTICE = /^\s*CANCEL+ATION (?:OF|IS ISSUED TO CANCEL) MARADMINS?\b/i;

/** The feed's messages and its cancellation notices. A message's text is kept when its description carries it. */
export function readMaradminFeed(xml: string): { records: MaradminRecord[]; notices: CancellationNotice[] } {
  const records: MaradminRecord[] = [];
  const notices: CancellationNotice[] = [];
  for (const match of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const item = match[1];
    const title = field(item, 'title');
    const url = field(item, 'link');
    const description = field(item, 'description');
    const number = description.match(/MARADMIN(?:\s+CANCELLATION)?\s+(\d{3}\/\d{2})/i)?.[1] || title.match(/\b(\d{3}\/\d{2})\b/)?.[1];
    const published = new Date(field(item, 'pubDate'));
    if (!number || !title || !/^https:\/\/[^\s"<>]+$/i.test(url) || Number.isNaN(published.getTime())) continue;
    if (NOTICE.test(title) || /\bMARADMIN\s+CANCELLATION\s+\d{3}\/\d{2}/i.test(description)) {
      const cancels = readMaradmin(title, null).cancels.filter((n) => n !== number);
      if (cancels.length) notices.push({ number, cancels, url, published_at: published.toISOString() });
      continue;
    }
    const body = messageTextIn(description);
    records.push({
      id: `maradmin-${number.replace('/', '-')}`, number, title, summary: (body && readMaradmin(title, body).purpose) || summaryFor(title), url, tags: tagsFor(title),
      audience: audienceFor(title), published_at: published.toISOString(), body,
      source_hash: createHash('sha256').update([number, title, url, description].join('\0')).digest('hex'),
    });
  }
  return { records, notices };
}

/** The feed's messages, its cancellation notices left out (they mark what they cancel, readMaradminFeed). */
export const parseMaradminFeed = (xml: string): MaradminRecord[] => readMaradminFeed(xml).records;

let inFlight: Promise<{ updated: number; inserted: number; fetchedAt: string }> | null = null;

function isFresh(ctx: AppContext) {
  const last = Date.parse(metaGet(ctx.db, 'maradmin_last_success') || '');
  return Number.isFinite(last) && Date.now() - last < ctx.config.maradmins.refreshMinutes * 60_000;
}

/**
 * The edition of the reading rules (shared/maradminText.ts) that what is kept of a message was read with. Raise it when a
 * rule changes what a text reads as: every kept message is then read again, once.
 */
export const READING_EDITION = '3';

interface Cancellation { target: string; by: string; at: string }

/**
 * Marks each message a later one cancels, once, with what cancelled it; whoever saved a message hears it was cancelled,
 * once the cache has been filled before (a first sync tells nobody about the past). A mark stays until a later edition
 * of the rules withdraws it (readAgain), so a message is marked once in an edition and its notice is kept once for
 * that edition: a cancellation that follows a withdrawn mark is told, whatever was said before.
 */
function markCancelled(ctx: AppContext, cancels: Cancellation[], tell: boolean) {
  const mark = ctx.db.prepare('UPDATE maradmins SET cancelled_by = ?, cancelled_at = ? WHERE number = ? AND cancelled_by IS NULL');
  const savers = ctx.db.prepare('SELECT s.user_id, m.id FROM maradmin_user_state s JOIN maradmins m ON m.id = s.maradmin_id WHERE m.number = ? AND s.saved_at IS NOT NULL');
  for (const c of cancels) {
    if (!mark.run(c.by, c.at, c.target).changes || !tell) continue;
    for (const s of savers.all(c.target) as Array<{ user_id: string; id: string }>) {
      notify(ctx, s.user_id, { kind: 'maradmin', title: `MARADMIN ${c.target}, which you saved, is cancelled`, message: `Cancelled by ${c.by}.`, actionUrl: `/maradmins?open=${encodeURIComponent(c.target)}`, dedupeKey: `maradmin-cancelled:${c.target}:${READING_EDITION}` });
    }
  }
}

/**
 * Reads every kept message again, from the text Vantage holds (its title where it holds no text), when what is kept was
 * read by an earlier edition of the rules. The list and the digest then say what the message's own page says. Only
 * what was read changes; the text stays as it was kept. A cancelled mark that the message named for it no longer
 * supports passes to another kept message or a notice that cancels the same message, and nobody is told: it is as
 * cancelled as it was. Where there is none the mark is withdrawn, and whoever saved the message hears that Vantage no
 * longer reads it so, which is all Vantage knows of it. A notice's mark is no reading of a kept message, and stays.
 */
function readAgain(ctx: AppContext, cancels: Cancellation[]) {
  if (metaGet(ctx.db, 'maradmin_reading') === READING_EDITION) return;
  const held = ctx.db.prepare('SELECT id, number, title, body, published_at, cancelled_by FROM maradmins').all() as Array<{ id: string; number: string; title: string; body: string | null; published_at: string; cancelled_by: string | null }>;
  const save = ctx.db.prepare('UPDATE maradmins SET summary = ?, facts = ? WHERE id = ?');
  const cancelledBy = new Map<string, string[]>();
  for (const m of held) {
    const reading = readMaradmin(m.title, m.body);
    save.run((m.body && reading.purpose) || summaryFor(m.title), JSON.stringify(factsOf(reading)), m.id);
    cancelledBy.set(m.number, reading.cancels);
    for (const target of reading.cancels) if (target !== m.number) cancels.push({ target, by: `MARADMIN ${m.number}`, at: m.published_at });
  }
  const remark = ctx.db.prepare('UPDATE maradmins SET cancelled_by = ?, cancelled_at = ? WHERE id = ?');
  const savers = ctx.db.prepare('SELECT user_id FROM maradmin_user_state WHERE maradmin_id = ? AND saved_at IS NOT NULL');
  for (const m of held) {
    const by = m.cancelled_by?.startsWith('MARADMIN ') ? m.cancelled_by.slice('MARADMIN '.length) : null;
    if (!by || cancelledBy.get(by)?.includes(m.number) !== false) continue;
    const other = cancels.find((c) => c.target === m.number && c.by !== m.cancelled_by);
    remark.run(other?.by ?? null, other?.at ?? null, m.id);
    if (other) continue;
    for (const s of savers.all(m.id) as Array<{ user_id: string }>) {
      notify(ctx, s.user_id, { kind: 'maradmin', title: `MARADMIN ${m.number}, which you saved, is no longer marked cancelled`, message: `Vantage had read MARADMIN ${by} as cancelling it, and no longer reads it so.`, actionUrl: `/maradmins?open=${encodeURIComponent(m.number)}`, dedupeKey: `maradmin-standing:${m.number}:${READING_EDITION}` });
    }
  }
  metaSet(ctx.db, 'maradmin_reading', READING_EDITION);
}

/**
 * Reads kept messages again without the feed, when the rules have changed since they were read: the feed may be off or
 * failing, and the list and the digest are served from what is kept either way. One read of a setting when nothing is due.
 */
export function readKeptAgain(ctx: AppContext) {
  if (metaGet(ctx.db, 'maradmin_reading') === READING_EDITION) return;
  ctx.db.transaction(() => {
    const cancels: Cancellation[] = [];
    readAgain(ctx, cancels);
    markCancelled(ctx, cancels, metaGet(ctx.db, 'maradmin_initialized') === '1');
  })();
}

export function upsertMaradmins(ctx: AppContext, records: MaradminRecord[], notices: CancellationNotice[] = []) {
  const initialized = metaGet(ctx.db, 'maradmin_initialized') === '1';
  const known = new Set((ctx.db.prepare('SELECT number FROM maradmins').all() as Array<{ number: string }>).map((r) => r.number));
  const inserted = records.filter((r) => !known.has(r.number));
  const fetchedAt = now();
  // Text once held is kept when a later feed carries none, and so is the summary read from it.
  const upsert = ctx.db.prepare(`INSERT INTO maradmins (id, number, title, summary, url, tags, audience, published_at, source_hash, fetched_at, body, body_source, facts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(number) DO UPDATE SET title = excluded.title, url = excluded.url, tags = excluded.tags, audience = excluded.audience, published_at = excluded.published_at,
      source_hash = excluded.source_hash, fetched_at = excluded.fetched_at,
      summary = CASE WHEN excluded.body IS NULL AND maradmins.body IS NOT NULL THEN maradmins.summary ELSE excluded.summary END,
      facts = CASE WHEN excluded.body IS NULL AND maradmins.body IS NOT NULL THEN maradmins.facts ELSE excluded.facts END,
      body_source = CASE WHEN excluded.body IS NULL THEN maradmins.body_source ELSE excluded.body_source END,
      body = COALESCE(excluded.body, maradmins.body)`);
  ctx.db.transaction(() => {
    const cancels: Cancellation[] = [];
    for (const r of records) {
      const reading = readMaradmin(r.title, r.body ?? null);
      upsert.run(r.id, r.number, r.title, r.summary, r.url, JSON.stringify(r.tags), JSON.stringify(r.audience), r.published_at, r.source_hash, fetchedAt,
        r.body ?? null, r.body ? 'feed' : null, JSON.stringify(factsOf(reading)));
      for (const target of reading.cancels) if (target !== r.number) cancels.push({ target, by: `MARADMIN ${r.number}`, at: r.published_at });
    }
    for (const n of notices) for (const target of n.cancels) cancels.push({ target, by: `cancellation notice ${n.number}`, at: n.published_at });
    readAgain(ctx, cancels);
    markCancelled(ctx, cancels, initialized);
    metaSet(ctx.db, 'maradmin_initialized', '1');
    metaSet(ctx.db, 'maradmin_last_success', fetchedAt);
    metaSet(ctx.db, 'maradmin_last_error', '');
    if (initialized && inserted.length) {
      const users = ctx.db.prepare('SELECT id FROM users WHERE active = 1').all() as Array<{ id: string }>;
      for (const r of inserted.slice(0, 10)) for (const u of users) notify(ctx, u.id, { kind: 'maradmin', title: `New MARADMIN ${r.number}`, message: r.title, actionUrl: `/maradmins?open=${encodeURIComponent(r.number)}`, dedupeKey: `maradmin:${r.number}` });
    }
  })();
  return { updated: records.length, inserted: inserted.length, fetchedAt };
}

/** A page is fetched for a message's text only on the feed's own host: a link in the feed can point Vantage nowhere else. */
const onFeedHost = (ctx: AppContext, url: string) => {
  try { return new URL(url).protocol === 'https:' && new URL(url).host === new URL(ctx.config.maradmins.source).host; } catch { return false; }
};

/**
 * Where the feed carried no text, the newest messages' own pages are read for it, when the deployment allows that
 * second kind of outbound request (VANTAGE_MARADMIN_FETCH_PAGES, ADR-0068). A page that holds no message is not asked
 * again for a week; one that could not be read is due again an hour later, at the
 * first read of the feed after that. One page at a time, a few a sync.
 */
export async function fillMessageText(ctx: AppContext, fetcher: typeof fetch = fetch) {
  const cfg = ctx.config.maradmins;
  if (!cfg.fetchPages) return 0;
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // The messages never looked at come first, then the ones looked at longest ago: pages that fail every time cannot
  // take every place in a read from the messages behind them.
  const missing = ctx.db.prepare('SELECT id, number, title, url FROM maradmins WHERE body IS NULL AND (text_checked_at IS NULL OR text_checked_at < ?) ORDER BY CASE WHEN text_checked_at IS NULL THEN 0 ELSE 1 END, text_checked_at, published_at DESC LIMIT ?')
    .all(weekAgo, cfg.pagesPerSync) as Array<{ id: string; number: string; title: string; url: string }>;
  const save = ctx.db.prepare("UPDATE maradmins SET body = ?, body_source = 'page', summary = ?, facts = ?, text_checked_at = ? WHERE id = ? AND body IS NULL");
  const checked = ctx.db.prepare('UPDATE maradmins SET text_checked_at = ? WHERE id = ?');
  // Dated so that the week runs out an hour from now.
  const dueInAnHour = () => new Date(Date.now() - 7 * 86_400_000 + 3_600_000).toISOString();
  let filled = 0;
  const failed: string[] = [];
  for (const m of missing) {
    if (!onFeedHost(ctx, m.url)) { checked.run(now(), m.id); continue; }
    try {
      const response = await fetcher(m.url, { headers: { accept: 'text/html', 'user-agent': 'Vantage/5' }, redirect: 'error', signal: AbortSignal.timeout(12_000) });
      // A page that is gone has answered. Any other refusal says nothing about what the page holds.
      if (!response.ok && response.status !== 404 && response.status !== 410) throw new Error(`the page answered ${response.status}`);
      const body = response.ok ? messageTextIn(decode((await response.text()).slice(0, 2_000_000))) : null;
      if (!body) { checked.run(now(), m.id); continue; }
      const reading = readMaradmin(m.title, body);
      ctx.db.transaction(() => {
        save.run(body, reading.purpose || summaryFor(m.title), JSON.stringify(factsOf(reading)), now(), m.id);
        markCancelled(ctx, reading.cancels.filter((n) => n !== m.number).map((target) => ({ target, by: `MARADMIN ${m.number}`, at: now() })), true);
      })();
      filled += 1;
    } catch (e) { checked.run(dueInAnHour(), m.id); failed.push(`${m.number}: ${(e as Error).message}`); }
  }
  if (failed.length) console.warn(`${plural(failed.length, 'MARADMIN page')} could not be read; asked for again at the first read of the feed an hour or more from now. The first was ${failed[0]}`);
  return filled;
}

async function refresh(ctx: AppContext) {
  const response = await fetch(ctx.config.maradmins.source, { headers: { accept: 'application/rss+xml, application/xml;q=0.9', 'user-agent': 'Vantage/5' }, signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Official feed returned ${response.status}.`);
  const { records, notices } = readMaradminFeed(await response.text());
  if (!records.length) throw new Error('Official feed contained no readable MARADMIN entries.');
  const result = upsertMaradmins(ctx, records, notices);
  // The list is answered without waiting on pages; their text arrives for the next read.
  fillMessageText(ctx).catch((e: Error) => console.warn('MARADMIN text could not be fetched; the next read tries again:', e.message));
  return result;
}

export async function syncMaradmins(ctx: AppContext, { force = false } = {}) {
  // Before anything that can end the call early: a feed that is off or failing reads nothing again by itself.
  readKeptAgain(ctx);
  if (!ctx.runtime.maradminsEnabled) return { disabled: true } as const;
  if (!force && isFresh(ctx)) return { fresh: true, fetchedAt: metaGet(ctx.db, 'maradmin_last_success') } as const;
  if (inFlight) return inFlight;
  inFlight = refresh(ctx)
    .catch((error: Error) => { metaSet(ctx.db, 'maradmin_last_error', String(error.message || error).slice(0, 300)); throw error; })
    .finally(() => { inFlight = null; });
  return inFlight;
}

export function maradminSyncState(ctx: AppContext): MaradminSyncState {
  const counts = ctx.db.prepare('SELECT COUNT(*) AS n, COUNT(body) AS text FROM maradmins').get() as { n: number; text: number };
  return {
    enabled: ctx.runtime.maradminsEnabled, source: 'Official Marines.mil RSS feed',
    lastSuccess: metaGet(ctx.db, 'maradmin_last_success'), lastError: metaGet(ctx.db, 'maradmin_last_error') || null,
    count: counts.n, withText: counts.text,
  };
}

type StoredMaradmin = Omit<Maradmin, 'tags' | 'audience' | 'facts' | 'has_text' | 'for_you'> & { tags: string; audience: string; facts: string | null; has_text: number; body?: string | null };
const LISTED = `m.id, m.number, m.title, m.summary, m.url, m.tags, m.audience, m.published_at, m.source_hash, m.fetched_at, m.body IS NOT NULL AS has_text, m.body_source,
  m.cancelled_by, m.cancelled_at, m.facts, s.read_at, s.saved_at`;

/** The reader's pay grade and MOS, which a message is matched against; either may be unset. */
function readerOf(ctx: AppContext, user: { rank_id: string | null; mos: string | null }) {
  const grade = user.rank_id ? (ctx.db.prepare('SELECT grade FROM ranks WHERE id = ?').get(user.rank_id) as { grade: string } | undefined)?.grade ?? null : null;
  return { grade, mos: user.mos };
}

function listed(row: StoredMaradmin, reader: { grade: string | null; mos: string | null }): Maradmin {
  const { body: _body, ...rest } = row;
  // A message kept before its text was read has no facts yet: its title still says what it cancels and whom it names.
  const facts = row.facts ? JSON.parse(row.facts) as MaradminFacts : factsOf(readMaradmin(row.title, null));
  return { ...rest, tags: JSON.parse(row.tags || '[]') as string[], audience: JSON.parse(row.audience || '[]') as string[], has_text: Boolean(row.has_text), facts, for_you: namesReader(facts, reader) };
}

/** The newest messages as the reader's list shows them, without their text. */
export function listMaradmins(ctx: AppContext, user: { id: string; rank_id: string | null; mos: string | null }): Maradmin[] {
  const reader = readerOf(ctx, user);
  const rows = ctx.db.prepare(`SELECT ${LISTED} FROM maradmins m LEFT JOIN maradmin_user_state s ON s.maradmin_id = m.id AND s.user_id = ? ORDER BY m.published_at DESC LIMIT 250`).all(user.id) as StoredMaradmin[];
  return rows.map((r) => listed(r, reader));
}

/** One message with its text and everything read from it, or null when there is none by that id. */
export function maradminDetail(ctx: AppContext, user: { id: string; rank_id: string | null; mos: string | null }, id: string): MaradminDetail | null {
  const row = ctx.db.prepare(`SELECT ${LISTED}, m.body FROM maradmins m LEFT JOIN maradmin_user_state s ON s.maradmin_id = m.id AND s.user_id = ? WHERE m.id = ?`).get(user.id, id) as StoredMaradmin | undefined;
  if (!row) return null;
  const body = row.body ?? null;
  return { ...listed(row, readerOf(ctx, user)), body, text_cut: keptInPart(body), reading: readMaradmin(row.title, body) };
}

const DATE_SAYS = { deadline: 'Due', effective: 'Takes effect', ends: 'Ends' } as const;
const DIGEST_LINES = 6;

/**
 * What the weekly digest says of MARADMINs (ADR-0068): the dates still ahead in the messages the reader saved, then the
 * week's messages, those that name the reader's grade or MOS apart from the rest. A cancelled message is in none of them.
 * `since` is an instant; `today` and `soon` are the reader's days.
 */
export function maradminDigest(ctx: AppContext, userId: string, window: { since: string; today: string; soon: string }) {
  const user = ctx.db.prepare('SELECT id, rank_id, mos FROM users WHERE id = ?').get(userId) as { id: string; rank_id: string | null; mos: string | null } | undefined;
  if (!user) return { dates: [], named: [], rest: [] };
  const standing = listMaradmins(ctx, user).filter((m) => !m.cancelled_at);
  const dates = standing.filter((m) => m.saved_at)
    .flatMap((m) => (m.facts?.dates ?? []).filter((d) => d.date >= window.today && d.date <= window.soon).map((d) => ({ date: d.date, line: `${DATE_SAYS[d.kind]} ${d.date}: ${m.number} ${m.title}` })))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, DIGEST_LINES).map((d) => d.line);
  const week = standing.filter((m) => m.published_at >= window.since);
  const why = (m: Maradmin) => m.for_you.map((w) => (w === 'mos' ? 'MOS' : 'grade')).join(' and ');
  return {
    dates,
    named: week.filter((m) => m.for_you.length).slice(0, DIGEST_LINES).map((m) => `${m.number}: ${m.title} (names your ${why(m)})`),
    rest: week.filter((m) => !m.for_you.length).slice(0, DIGEST_LINES).map((m) => `${m.number}: ${m.title}`),
  };
}
