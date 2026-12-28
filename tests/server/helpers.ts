import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { inflateSync } from 'node:zlib';
import { loadConfig } from '../../server/config.ts';
import { createApp, createContext } from '../../server/app.ts';
import type { AppContext } from '../../server/context.ts';
import { resetLimiters } from '../../server/auth/limiter.ts';
import { LEASE_KEY, tryAcquire } from '../../server/db/writerLease.ts';
import { addMember } from '../../server/services/org.ts';
import { zonedDay } from '../../server/lib/clock.ts';

export interface TestApp {
  ctx: AppContext;
  base: string;
  close: () => Promise<void>;
  call: (method: string, path: string, opts?: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: Buffer; binary?: boolean }) => Promise<{ status: number; body: any; headers: Headers; text: string; buffer?: Buffer }>;
  setupOperator: () => Promise<{ token: string; id: string; unitId: string }>;
  register: (username: string, extra?: Record<string, unknown>) => Promise<{ token: string; id: string }>;
  login: (username: string, password?: string) => Promise<{ status: number; body: any }>;
}

export const PASSWORD = 'cobalt-orbit-velvet-anchor-927';

/** Leaves an import of this person's as a server running it has it, and says what state it is in when asked. */
export function runningImport(db: AppContext['db'], userId: string): () => string {
  const at = '2026-12-08T12:00:00.000Z';
  db.prepare("INSERT INTO source_files (id, user_id, filename, content_type, kind, byte_size, sha256, content, created_at) VALUES ('file-1', ?, 'tracker.csv', 'text/csv', 'delimited', 1, 'x', x'61', ?)").run(userId, at);
  db.prepare("INSERT INTO import_jobs (id, source_file_id, user_id, sheet_name, status, created_at, updated_at) VALUES ('job-1', 'file-1', ?, 'Sheet1', 'running', ?, ?)").run(userId, at, at);
  return () => (db.prepare("SELECT status FROM import_jobs WHERE id = 'job-1'").get() as { status: string }).status;
}

/**
 * Holds a database's writer lease as a running server does, for a test that then compares the database or the lease with
 * what it was. A server's own lease is renewed every 20 seconds and lapses in 60, so on a slow machine it would change, or
 * run out, while a script the test started is still going. This one is dated an hour ahead: it is live for the whole test
 * with nothing to renew it, and a change to it is somebody else's.
 */
export function steadyLease(db: AppContext['db']): { id: string; release: () => void } {
  const id = randomUUID();
  const holder = tryAcquire(db, id, Date.now() + 3_600_000);
  if (holder) throw new Error(`The lease is held already, by ${holder.id}.`);
  return { id, release: () => { db.prepare('DELETE FROM meta WHERE key = ?').run(LEASE_KEY); } };
}

/**
 * A whole EDIPI in a text: ten digits standing on their own. A build id and a record's id are hex, and either may
 * hold ten digits in a row by chance ("1a1b414543096812"). A run inside one is not an EDIPI, and a check that reads it
 * as one fails on whichever build or id happens to hold it.
 */
export const WHOLE_EDIPI = /(?<![0-9a-z])\d{10}(?![0-9a-z])/i;

/** Today in the test instance's timezone, as a Marine there would date an entry. The UTC date is tomorrow every evening. */
export const today = () => zonedDay(process.env.VANTAGE_TIMEZONE || 'America/New_York');

export async function startApp(env: Record<string, string> = {}): Promise<TestApp> {
  const config = loadConfig({
    ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: ':memory:', VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false',
    VANTAGE_SECRET: 'test-secret-test-secret-test-secret-1234', VANTAGE_PUBLIC_URL: 'http://localhost:5173', VANTAGE_OPERATOR: '', VANTAGE_STAFF_SECOND_FACTOR: 'false', VANTAGE_BROWSER_BACKUPS: 'true', ...env,
  } as NodeJS.ProcessEnv);
  const ctx = createContext(config);
  const app = createApp(ctx);
  const server = app.listen(0);
  // A test that runs a script waits for it with this process held, and the app under test lives in this process. Past the
  // five seconds a server keeps an idle connection, the next call went out on one it was closing and failed as "fetch failed".
  server.keepAliveTimeout = 0;
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  resetLimiters();

  const call: TestApp['call'] = async (method, path, opts = {}) => {
    const headers: Record<string, string> = { ...(opts.raw ? {} : { 'content-type': 'application/json' }), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.headers || {}) };
    const res = await fetch(base + path, { method, headers, body: opts.raw ? new Uint8Array(opts.raw) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    if (opts.binary) { const buffer = Buffer.from(await res.arrayBuffer()); return { status: res.status, body: null, headers: res.headers, text: '', buffer }; }
    const text = await res.text();
    let body: any;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { status: res.status, body, headers: res.headers, text };
  };

  const login = async (username: string, password = PASSWORD) => call('POST', '/api/auth/login', { body: { username, password } });

  const setupOperator = async () => {
    const res = await call('POST', '/api/auth/setup', { body: { username: 'bolger', password: PASSWORD, first_name: 'Evan', last_name: 'Bolger', rank_id: 'Cpl', mos: '3451', email: 'bolger@example.mil', unit_name: 'G-8 Comptroller', unit_short_name: 'G8' } });
    if (res.status !== 200) throw new Error(`setup failed: ${res.status} ${JSON.stringify(res.body)}`);
    const me = await call('GET', '/api/me', { token: res.body.token });
    return { token: res.body.token as string, id: me.body.user.id as string, unitId: 'G8' };
  };

  const register = async (username: string, extra: Record<string, unknown> = {}) => {
    const res = await call('POST', '/api/auth/register', { body: { username, password: PASSWORD, first_name: username.charAt(0).toUpperCase() + username.slice(1), last_name: 'Marine', rank_id: 'LCpl', ...extra } });
    if (res.status !== 200) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    const me = await call('GET', '/api/me', { token: res.body.token });
    return { token: res.body.token as string, id: me.body.user.id as string };
  };

  return {
    ctx, base, call, setupOperator, register, login,
    close: async () => { await new Promise<void>((r) => server.close(() => r())); try { ctx.db.close(); } catch {} },
  };
}

/**
 * Seat someone in a unit. Through the API when the enroller may enroll them directly (they already lead them); a
 * freshly registered account accepts a join code or invitation itself in the product, so tests seat it in the service.
 */
/**
 * What a 2-Way UMT resolves on besides the line being gone from the report: the invoice verified posted and the payment
 * verified matched in DAI. A test about something else calls this so that its case can resolve.
 */
export async function verifyUmtPrerequisites(app: TestApp, token: string, id: string) {
  for (const [check, step] of [['invoice_posted', 'verify_invoice'], ['payment_matched', 'verify_matched']] as const) {
    const r = await app.call('POST', `/api/work/items/${id}/entries`, { token, body: { kind: 'verification', check, result: 'verified', reference: `DAI, ${check.replace('_', ' ')}`, step } });
    if (r.status !== 201) throw new Error(`${check}: ${r.status} ${JSON.stringify(r.body)}`);
  }
}

export async function enroll(app: TestApp, operatorToken: string, unitId: string, userId: string, roleKey?: string) {
  const res = await app.call('POST', `/api/org/units/${unitId}/members`, { token: operatorToken, body: { user_id: userId, role_id: roleKey ? `${unitId}:${roleKey}` : null } });
  if (res.status === 201) return;
  if (res.body?.code !== 'invite_required') throw new Error(`enroll failed: ${res.status} ${JSON.stringify(res.body)}`);
  addMember(app.ctx, userId, unitId, { invitedBy: null });
  if (roleKey) app.ctx.db.prepare('INSERT OR IGNORE INTO member_roles (user_id, role_id, unit_id, granted_by, created_at) VALUES (?, ?, ?, NULL, ?)').run(userId, `${unitId}:${roleKey}`, unitId, new Date().toISOString());
}

export type GenAiAnswer = { status?: number; json?: unknown; html?: string; headers?: Record<string, string> };
/** A stand-in for the GenAI provider. A handler may answer later (a Promise), as a slow provider would. */
export function mockGenAi(handler: (body: any, url: string) => GenAiAnswer | Promise<GenAiAnswer>): Promise<{ url: string; close: () => void; calls: any[] }> {
  const calls: any[] = [];
  const server: Server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => {
      const body = data ? JSON.parse(data) : {};
      calls.push({ url: req.url, auth: req.headers.authorization, body });
      void Promise.resolve(handler(body, req.url || '')).then((out) => {
        if (out.html != null) { res.writeHead(out.status || 200, { 'content-type': 'text/html; charset=UTF-8' }); res.end(out.html); return; }
        res.writeHead(out.status || 200, { 'content-type': 'application/json', ...out.headers });
        res.end(JSON.stringify(out.json));
      });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, close: () => server.close(), calls })));
}

/**
 * A stand-in for clamd (INSTREAM): finds a file that begins with the EICAR test string, and holds its answer while a
 * gate is shut. It does not look inside archives, which is why an import scans each file a ZIP carries on its own.
 *
 * It keeps its side of the connection open after the scanner client has ended its own (allowHalfOpen), as clamd does:
 * otherwise the connection would close the moment the file had been sent, the client would read that as no verdict,
 * and nothing would be held at all.
 */
export async function fakeClamd() {
  let hold: Promise<void> = Promise.resolve();
  let letGo = () => {};
  let arrived = () => {};
  const server = createNetServer({ allowHalfOpen: true }, (socket) => {
    let data = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (c) => {
      data = Buffer.concat([data, c]);
      if (data.length >= 4 && data.subarray(-4).equals(Buffer.alloc(4))) {
        // zINSTREAM, a null, the first chunk's four-byte length, then the file.
        const answer = data.subarray(14).toString('latin1').startsWith(EICAR.toString('latin1')) ? 'stream: Win.Test.EICAR_HDB-1 FOUND\0' : 'stream: OK\0';
        arrived();
        void hold.then(() => socket.end(answer));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return {
    address: `tcp://127.0.0.1:${(server.address() as { port: number }).port}`,
    /** Opens a gate still shut, so a test that fails while a file is held does not wait out the scanner client's timeout. */
    close: () => { letGo(); server.close(); },
    /** Shuts the gate: no answer leaves until `release`. `seen` resolves once a file has reached the scanner. */
    gate() {
      let release!: () => void;
      hold = new Promise<void>((r) => { release = r; });
      letGo = release;
      const seen = new Promise<void>((r) => { arrived = r; });
      return { seen, release: () => { hold = Promise.resolve(); release(); } };
    },
  };
}
export const EICAR = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');

/**
 * Whether a request is still unanswered after a pause many times longer than a scan nobody held would take. A test that
 * changes something "while the scanner has the file" proves with this that the scanner does have it.
 */
export async function unanswered(request: Promise<unknown>) {
  let answered = false;
  void request.then(() => { answered = true; }, () => { answered = true; });
  await new Promise((r) => setTimeout(r, 150));
  return !answered;
}

/**
 * One run of text on a page: where its baseline starts, measured from the page's top left, and how it was set. `tag` is
 * what the run is marked as in a tagged PDF (a structure type, or Artifact for what a screen reader passes over), and
 * `mcid` its content's number on the page where it belongs to the structure; both are null for text marked as nothing.
 */
export interface PdfRun { x: number; top: number; size: number; font: string; text: string; tag: string | null; mcid: number | null }
/** A rectangle a page draws (a box, a bar or a table's band), from the page's top left. */
export interface PdfRect { x: number; top: number; w: number; h: number }
export interface PdfPage { width: number; height: number; runs: PdfRun[]; rects: PdfRect[]; /** The page's object number. */ id: number; /** How many of its painted paths are marked as artifacts, and how many are marked as nothing. */ paths: { artifact: number; unmarked: number }; /** Its form fields, by name, with the structure key each is filed under. */ fields: Array<{ name: string; tooltip: string | null; structParent: number | null }>; tabs: string | null }
/** A part of a tagged PDF's structure: its type, what it holds in reading order, and the text drawn as its own content. */
export interface PdfPart { type: string; kids: PdfPart[]; text: string; /** A header cell's scope. */ scope: string | null; /** The form fields filed under it, by name. */ fields: string[] }
export interface PdfStructure { marked: boolean; lang: string | null; displayTitle: boolean; version: string; root: PdfPart | null; /** Every part, in reading order. */ parts: PdfPart[] }

/** The bytes PDFKit writes for the characters of WinAnsi that Latin-1 does not hold. */
const WIN_ANSI: Record<number, string> = { 0x80: '€', 0x85: '…', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '\u2014', 0x8a: 'Š', 0x9a: 'š', 0x8e: 'Ž', 0x9e: 'ž', 0x8c: 'Œ', 0x9c: 'œ', 0x9f: 'Ÿ', 0x8b: '‹', 0x9b: '›' };

/**
 * What a PDF drawn by PDFKit puts on each page, in page order: every run of text with where it starts, and every
 * rectangle. PDFKit writes one text block per line, with the line's position in a matrix of its own, so a wrapped
 * paragraph reads here as one run a line. A test of layout asks this where text landed; it does not render the page.
 * Only what PDFKit's standard fonts write is read (WinAnsi hex strings).
 */
export function pdfLayout(pdf: Buffer): PdfPage[] {
  const raw = pdf.toString('latin1');
  const objectAt = new Map<number, number>();
  for (const m of raw.matchAll(/(?:^|\n)(\d+) 0 obj\n/g)) objectAt.set(Number(m[1]), m.index + (m[0].startsWith('\n') ? 1 : 0));
  const body = (id: number) => { const at = objectAt.get(id); if (at === undefined) throw new Error(`no object ${id}`); return raw.slice(at, raw.indexOf('\nendobj', at)); };
  const stream = (id: number) => {
    const at = objectAt.get(id)!; const head = raw.indexOf('stream\n', at); const length = Number(/\/Length (\d+)/.exec(raw.slice(at, head))?.[1]);
    return inflateSync(pdf.subarray(head + 7, head + 7 + length)).toString('latin1');
  };
  const root = [...objectAt.keys()].find((id) => /\/Type \/Pages\b/.test(body(id)));
  if (root === undefined) throw new Error('the file has no page tree');
  const kids = [...(/\/Kids \[([^\]]*)\]/.exec(body(root))?.[1] ?? '').matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  return kids.map((kid) => {
    const page = body(kid);
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(page)!;
    const width = Number(box[1]); const height = Number(box[2]);
    const content = stream(Number(/\/Contents (\d+) 0 R/.exec(page)![1]));
    const runs: PdfRun[] = [];
    // The page in the order it is written: a marked sequence opening or closing, a text block, a path painted.
    const marks: Array<{ tag: string; mcid: number | null }> = [];
    const paths = { artifact: 0, unmarked: 0 };
    for (const m of content.matchAll(/(?:^|\n)\/(\w+)(?: <<\n([\s\S]*?)\n>>)? (?:BDC|BMC)(?=\n|$)|(?:^|\n)(EMC)(?=\n|$)|BT\n([\s\S]*?)\nET|(?:^|\n)(S|f|f\*|B|B\*)(?=\n|$)/g)) {
      if (m[1]) { const id = /\/MCID (\d+)/.exec(m[2] ?? ''); marks.push({ tag: m[1], mcid: id ? Number(id[1]) : null }); continue; }
      if (m[3]) { if (!marks.pop()) throw new Error('a marked sequence is closed that was never opened'); continue; }
      const artifact = marks.some((k) => k.tag === 'Artifact');
      if (m[5]) { if (artifact) paths.artifact++; else if (!marks.length) paths.unmarked++; continue; }
      const at = /1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm/.exec(m[4]); const font = /\/(F\d+) ([\d.]+) Tf/.exec(m[4]);
      if (!at || !font) continue;
      const text = [...m[4].matchAll(/<([0-9a-f]*)>/g)].map((h) => Buffer.from(h[1], 'hex')).map((b) => [...b].map((c) => WIN_ANSI[c] ?? String.fromCharCode(c)).join('')).join('');
      const mark = artifact ? { tag: 'Artifact', mcid: null } : marks[marks.length - 1] ?? { tag: null, mcid: null };
      runs.push({ x: Number(at[1]), top: height - Number(at[2]), size: Number(font[2]), font: font[1], text, tag: mark.tag, mcid: mark.mcid });
    }
    if (marks.length) throw new Error(`a page ends with ${marks.length} marked sequences still open`);
    const rects = [...content.matchAll(/(?:^|\n)(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) re\n/g)].map((m) => ({ x: Number(m[1]), top: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }));
    const annots = [...(/\/Annots \[([^\]]*)\]/.exec(page)?.[1] ?? '').matchAll(/(\d+) 0 R/g)].map((a) => body(Number(a[1])));
    const fields = annots.filter((a) => /\/Subtype \/Widget\b/.test(a)).map((a) => ({ name: /\/T \(([^)]*)\)/.exec(a)?.[1] ?? '', tooltip: /\/TU \(((?:[^()\\]|\\.)*)\)/.exec(a)?.[1] ?? null, structParent: /\/StructParent (\d+)/.test(a) ? Number(/\/StructParent (\d+)/.exec(a)![1]) : null }));
    return { width, height, runs, rects, id: kid, paths, fields, tabs: /\/Tabs \/(\w+)/.exec(page)?.[1] ?? null };
  });
}

/**
 * The structure of a tagged PDF drawn by PDFKit, as a screen reader is given it: the tree under the Document, each
 * part with its type, its parts in reading order and the text marked as its own content. Null root when the file has
 * no structure. Read from the file's objects, which PDFKit writes uncompressed.
 */
export function pdfStructure(pdf: Buffer): PdfStructure {
  const raw = pdf.toString('latin1');
  const objectAt = new Map<number, number>();
  for (const m of raw.matchAll(/(?:^|\n)(\d+) 0 obj\n/g)) objectAt.set(Number(m[1]), m.index + (m[0].startsWith('\n') ? 1 : 0));
  const body = (id: number) => { const at = objectAt.get(id); if (at === undefined) throw new Error(`no object ${id}`); return raw.slice(at, raw.indexOf('\nendobj', at)); };
  const catalog = body([...objectAt.keys()].find((id) => /\/Type \/Catalog\b/.test(body(id)))!);
  const refOf = (text: string, key: string) => { const m = new RegExp(`/${key} (\\d+) 0 R`).exec(text); return m ? Number(m[1]) : null; };
  const markInfo = refOf(catalog, 'MarkInfo'); const prefs = refOf(catalog, 'ViewerPreferences'); const treeRoot = refOf(catalog, 'StructTreeRoot');
  const out: PdfStructure = {
    marked: markInfo !== null && /\/Marked true\b/.test(body(markInfo)), lang: /\/Lang \(([^)]*)\)/.exec(catalog)?.[1] ?? null,
    displayTitle: prefs !== null && /\/DisplayDocTitle true\b/.test(body(prefs)), version: /^%PDF-([\d.]+)/.exec(raw)?.[1] ?? '', root: null, parts: [],
  };
  if (treeRoot === null) return out;
  // The text of each marked content, by page and number, and the form fields by the key they are filed under.
  const pages = pdfLayout(pdf);
  const textAt = new Map<string, string[]>();
  for (const page of pages) for (const r of page.runs) if (r.mcid !== null) { const k = `${page.id}:${r.mcid}`; textAt.set(k, [...(textAt.get(k) ?? []), r.text]); }
  const fieldByObject = new Map<number, string>();
  for (const [id] of objectAt) { const b = body(id); if (/\/Subtype \/Widget\b/.test(b)) fieldByObject.set(id, /\/T \(([^)]*)\)/.exec(b)?.[1] ?? ''); }
  const kidsOf = (text: string) => {
    const at = text.indexOf('/K ');
    if (at === -1) return '';
    if (text[at + 3] !== '[') return text.slice(at + 3, text.indexOf('\n', at) === -1 ? undefined : text.indexOf('\n', at));
    let depth = 0;
    for (let i = at + 3; i < text.length; i++) { if (text[i] === '[') depth++; else if (text[i] === ']' && --depth === 0) return text.slice(at + 4, i); }
    return '';
  };
  const read = (id: number): PdfPart => {
    const b = body(id);
    const part: PdfPart = { type: /\/S \/(\w+)/.exec(b)?.[1] ?? '', kids: [], text: '', scope: /\/Scope \/(\w+)/.exec(b)?.[1] ?? null, fields: [] };
    // The part's own page is the one named outside its list of content, which may name other pages for what ran on.
    const listed = kidsOf(b);
    const page = refOf(b.replace(listed, ''), 'Pg');
    const own: string[] = [];
    for (const k of listed.matchAll(/<<([\s\S]*?)>>|(\d+) 0 R|(\d+)/g)) {
      if (k[1] !== undefined) {
        if (/\/Type \/OBJR\b/.test(k[1])) { const field = fieldByObject.get(refOf(k[1], 'Obj')!); if (field !== undefined) part.fields.push(field); continue; }
        own.push(...(textAt.get(`${refOf(k[1], 'Pg')}:${/\/MCID (\d+)/.exec(k[1])![1]}`) ?? []));
      } else if (k[2] !== undefined) part.kids.push(read(Number(k[2])));
      else own.push(...(textAt.get(`${page}:${k[3]}`) ?? []));
    }
    part.text = own.join(' ').replace(/\s+/g, ' ').trim();
    return part;
  };
  const top = [...kidsOf(body(treeRoot)).matchAll(/(\d+) 0 R/g)].map((m) => read(Number(m[1])));
  out.root = top.find((p) => p.type === 'Document') ?? top[0] ?? null;
  const walk = (p: PdfPart) => { out.parts.push(p); p.kids.forEach(walk); };
  if (out.root) walk(out.root);
  return out;
}

