import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACRONYMS, MANUAL, MANUAL_TITLE, SCREEN_INDEX, TERMS, WORKFLOW_PARTS, figuresOf, readersLine, runsOf,
  type ManualChapter, type ManualSection, type ManualTable, type ManualWorkflow, type Run,
} from '../../shared/manual/index.ts';
import { PROJECT_ROOT } from '../config.ts';
import { artifact, block, ensureRoom, figure, newPdf, part, pdfBytes, textWidth } from '../lib/pdfDocument.ts';
import { FONT, INK, INK2, MARGINS, MUTED, TYPE, chapter, cover, frame, heightOf, kicker, section, subhead, type NavEntry } from '../lib/pdfDesign.ts';
import { table } from '../lib/pdfTable.ts';

/**
 * The manual as a printed book (ADR-0082), in the design every Vantage PDF shares (ADR-0070): a cover with the contents,
 * a chapter a part, each section under its number, each workflow in its eight parts beside their names, the pictures of
 * the application where the text calls for them, and the glossary last. The words are the ones Help → Manual shows,
 * from shared/manual, so the book and the page never disagree.
 */
export interface ManualPdfInput {
  /** The deployment's handling line, at the top and foot of every page. */
  marking: string;
  version: string;
  /** A picture's bytes by its file name, or null where this copy has none. */
  image?: (file: string) => Buffer | null;
}

/** Where a picture is: the build's copy of public/manual, or public/manual itself where nothing is built. */
export function manualImage(file: string): Buffer | null {
  if (!/^[a-z0-9-]+\.jpg$/.test(file)) return null;
  for (const dir of [join(PROJECT_ROOT, 'dist', 'manual'), join(PROJECT_ROOT, 'public', 'manual')]) {
    const path = join(dir, file);
    if (existsSync(path)) return readFileSync(path);
  }
  return null;
}

/** A JPEG's size in pixels, from its frame header; null for anything else. */
export function jpegSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

export function renderManualPdf(input: ManualPdfInput): Promise<Buffer> {
  const doc = newPdf({ margins: MARGINS.portrait, bufferPages: true, title: MANUAL_TITLE, subject: 'How to use Vantage, step by step', keywords: 'Vantage, manual, user guide' });
  return pdfBytes(doc, () => draw(doc, { image: manualImage, ...input }));
}

const cache = new Map<string, Promise<Buffer>>();

/**
 * The book for one handling line and version, drawn once: its words and pictures change only with a new build. A
 * drawing that fails is forgotten, so the next request tries again.
 */
export function manualPdf(marking: string, version: string): Promise<Buffer> {
  const key = `${version}\n${marking}`;
  const held = cache.get(key);
  if (held) return held;
  if (cache.size >= 4) cache.clear();
  const made = renderManualPdf({ marking, version });
  cache.set(key, made);
  made.catch(() => cache.delete(key));
  return made;
}

type Images = (file: string) => Buffer | null;
/** Each picture's number, by where it is shown (figuresOf). */
type Figures = Map<string, string>;

const LABEL_W = 100;
const GUTTER = 12;
const MONO = 'Courier';
/** The tallest a picture is drawn, so one never fills a page by itself. */
const MAX_FIGURE_H = 330;
/** A path through the menu, printed with a mark the standard fonts draw. */
const printed = (text: string) => text.replace(/ → /g, ' › ');
const bare = (text: string) => printed(text).replace(/\*\*|`/g, '');
const fontOf = (r: Run) => (r.strong ? FONT.bold : r.code ? MONO : FONT.regular);
const tall = (doc: PDFKit.PDFDocument, text: string, width: number, size: number = TYPE.body) => heightOf(doc, bare(text), FONT.regular, size, width, 2.2);

/** A paragraph of the manual's text: names on the screen in bold, values as typed in a fixed-width face. */
function rich(doc: PDFKit.PDFDocument, text: string, at: { x: number; width: number; after?: number }) {
  const runs = runsOf(printed(text));
  block(doc, 'P', () => runs.forEach((r, i) => {
    doc.font(fontOf(r)).fontSize(r.code ? TYPE.body - 0.3 : TYPE.body).fillColor(INK2);
    const opts = { width: at.width, lineGap: 2.2, continued: i < runs.length - 1 };
    if (i === 0) doc.text(r.text, at.x, doc.y, opts); else doc.text(r.text, opts);
  }));
  doc.x = doc.page.margins.left;
  doc.y += at.after ?? 4;
}

/** An item of a list: its mark or number, then its text, one paragraph of the list. */
function item(doc: PDFKit.PDFDocument, text: string, at: { x: number; width: number }, number?: number) {
  ensureRoom(doc, Math.min(tall(doc, text, at.width - 14), 60) + 4);
  const y = doc.y;
  artifact(doc, () => {
    if (number) doc.font(FONT.bold).fontSize(TYPE.body).fillColor(INK).text(`${number}.`, at.x, y, { width: 12, lineBreak: false });
    else doc.circle(at.x + 2.5, y + 4.2, 1.3).fill(MUTED);
  });
  doc.y = y;
  block(doc, 'LBody', () => rich(doc, text, { x: at.x + 14, width: at.width - 14, after: 2.5 }));
}

function list(doc: PDFKit.PDFDocument, items: string[], at: { x: number; width: number }) {
  part(doc, 'L', () => items.forEach((text) => part(doc, 'LI', () => item(doc, text, at))));
}

/** A picture of the application with its caption under it, kept on one page together. */
function screen(doc: PDFKit.PDFDocument, id: string, at: { x: number; width: number }, number: string, image: Images) {
  const s = SCREEN_INDEX.get(id);
  const bytes = s ? image(s.file) : null;
  const size = bytes ? jpegSize(bytes) : null;
  if (!s || !bytes || !size) return;
  let w = at.width; let h = (w * size.height) / size.width;
  if (h > MAX_FIGURE_H) { w = (w * MAX_FIGURE_H) / h; h = MAX_FIGURE_H; }
  const caption = `Figure ${number}. ${s.caption}`;
  ensureRoom(doc, h + tall(doc, caption, at.width, TYPE.small) + 18);
  const y = doc.y + 4;
  figure(doc, s.alt, () => {
    doc.image(bytes, at.x, y, { width: w, height: h });
    doc.lineWidth(0.4).strokeColor(MUTED).rect(at.x, y, w, h).stroke();
  });
  doc.y = y + h + 5;
  block(doc, 'Caption', () => doc.font(FONT.regular).fontSize(TYPE.small).fillColor(MUTED).text(printed(caption), at.x, doc.y, { width: at.width, lineGap: 1.2 }));
  doc.x = doc.page.margins.left;
  doc.y += 8;
}

/** One part of a workflow: its name in the left column, beside what it says. */
function partOf(doc: PDFKit.PDFDocument, name: string, firstLine: string, draw: (x: number, width: number) => void) {
  const left = doc.page.margins.left; const width = textWidth(doc) - LABEL_W - GUTTER;
  ensureRoom(doc, Math.min(tall(doc, firstLine, width), 48) + 8);
  const page = doc.page;
  const y = doc.y;
  block(doc, 'H4', () => kicker(doc, name, MUTED, { x: left, width: LABEL_W, lineGap: 1 }));
  const labelEnd = doc.y;
  doc.y = y;
  draw(left + LABEL_W + GUTTER, width);
  // On its own page a part ends below its label as well as its text; a part that ran onto a new page ends where its text does.
  doc.y = (doc.page === page ? Math.max(doc.y, labelEnd) : doc.y) + 3;
}

function workflow(doc: PDFKit.PDFDocument, w: ManualWorkflow, figures: Figures, image: Images) {
  subhead(doc, w.title, { keep: 90 });
  partOf(doc, WORKFLOW_PARTS.purpose, w.purpose, (x, width) => rich(doc, w.purpose, { x, width }));
  partOf(doc, WORKFLOW_PARTS.when, w.when, (x, width) => rich(doc, w.when, { x, width }));
  partOf(doc, WORKFLOW_PARTS.needs, w.needs[0], (x, width) => list(doc, w.needs, { x, width }));
  partOf(doc, WORKFLOW_PARTS.steps, w.steps[0].text, (x, width) => part(doc, 'L', () => w.steps.forEach((s, i) => part(doc, 'LI', () => {
    item(doc, s.text, { x, width }, i + 1);
    if (s.screen) screen(doc, s.screen, { x: x + 14, width: width - 14 }, figures.get(`${w.id}:${i}`) ?? '', image);
  }))));
  partOf(doc, WORKFLOW_PARTS.result, w.result, (x, width) => rich(doc, w.result, { x, width }));
  partOf(doc, WORKFLOW_PARTS.mistakes, w.mistakes[0], (x, width) => list(doc, w.mistakes, { x, width }));
  partOf(doc, WORKFLOW_PARTS.troubleshooting, w.troubleshooting[0].problem, (x, width) => list(doc, w.troubleshooting.map((t) => `**${t.problem}** ${t.fix}`), { x, width }));
  partOf(doc, WORKFLOW_PARTS.permissions, w.permissions, (x, width) => rich(doc, w.permissions, { x, width }));
}

/** A table column's share of the width, by how much its cells hold: a column of names stays narrow, a column of sentences is wide. */
function share(t: ManualTable, k: number): number {
  const mean = t.rows.reduce((sum, r) => sum + bare(r[k] ?? '').length, 0) / Math.max(t.rows.length, 1);
  return Math.min(Math.max(mean / 24, 1), 4);
}

async function sectionOf(doc: PDFKit.PDFDocument, c: ManualChapter, s: ManualSection, n: number, figures: Figures, image: Images) {
  const left = doc.page.margins.left; const width = textWidth(doc);
  section(doc, { heading: `${c.number}.${n}  ${s.title}`, keep: 60 });
  for (const p of s.paragraphs) { ensureRoom(doc, Math.min(tall(doc, p, width), 40)); rich(doc, p, { x: left, width, after: 5 }); }
  if (s.points?.length) list(doc, s.points, { x: left, width });
  if (s.screen) screen(doc, s.screen, { x: left, width }, figures.get(s.id) ?? '', image);
  if (s.table) {
    const t = s.table;
    await table(doc, {
      title: t.caption,
      columns: t.columns.map((label, k) => ({ key: String(k), label, width: share(t, k) })),
      rows: s.table.rows.map((r) => Object.fromEntries(r.map((cell, k) => [String(k), bare(cell)]))),
      empty: '', size: 8,
    });
  }
  for (const w of s.workflows ?? []) workflow(doc, w, figures, image);
}

async function glossary(doc: PDFKit.PDFDocument, nav: NavEntry[]) {
  chapter(doc, { number: 'A', label: 'Glossary', title: 'Glossary', sub: 'Every acronym this manual uses, spelled out, and the words Vantage gives a meaning of its own.', newPage: true }, nav);
  await table(doc, {
    title: 'Acronyms',
    columns: [{ key: 'term', label: 'Acronym', width: 1 }, { key: 'expansion', label: 'Stands for', width: 2.2 }, { key: 'meaning', label: 'Meaning', width: 4 }],
    rows: ACRONYMS.map((a) => ({ term: a.term, expansion: a.expansion ?? '', meaning: bare(a.meaning) })), empty: '', size: 8,
  });
  await table(doc, {
    title: 'Terms',
    columns: [{ key: 'term', label: 'Term', width: 1.6 }, { key: 'meaning', label: 'Meaning', width: 5 }],
    rows: TERMS.map((t) => ({ term: t.term, meaning: bare(t.meaning) })), empty: '', size: 8,
  });
}

async function draw(doc: PDFKit.PDFDocument, input: Required<ManualPdfInput>) {
  const nav: NavEntry[] = [];
  const contents = cover(doc, {
    kicker: 'User manual',
    title: MANUAL_TITLE,
    subtitle: 'How to use every part of Vantage, step by step, for every role.',
    details: [
      ['Version', `Vantage ${input.version}`],
      ['Chapters', `${MANUAL.length}, and a glossary`],
      ['Written for', 'Every role, from junior Marines to Vantage Administrators'],
      ['Pictures', 'Taken from a demonstration instance. Every person and figure in them is invented.'],
    ],
    about: 'Steps name each button, field and page in bold, exactly as the screen shows it. Help › Manual in the application holds the same words for the version in use; download this file again after an update.',
  });
  for (const c of MANUAL) {
    const figures = figuresOf(c);
    chapter(doc, { number: String(c.number), label: c.title, title: c.title, sub: c.summary, newPage: true }, nav);
    doc.font(FONT.regular).fontSize(TYPE.small).fillColor(MUTED).text(`Written for ${readersLine(c.readers)}.`, doc.page.margins.left, doc.y, { width: textWidth(doc) });
    doc.moveDown(0.6);
    for (const [i, s] of c.sections.entries()) await sectionOf(doc, c, s, i + 1, figures, input.image);
  }
  await glossary(doc, nav);
  contents(nav);
  frame(doc, { marking: input.marking, title: MANUAL_TITLE, context: `Vantage ${input.version}`, source: 'Prepared in Vantage from Help › Manual. The pictures show invented people only.', cover: true });
}
