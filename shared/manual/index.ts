import { EVERY_READER, READER_LABELS, type ManualChapter, type ManualReader, type ManualSection, type ManualWorkflow } from './model.ts';
import { ACCESSING } from './chapters/accessing.ts';
import { INTERFACE } from './chapters/interface.ts';
import { NAVIGATING } from './chapters/navigating.ts';
import { ROLES } from './chapters/roles.ts';
import { MODULES } from './chapters/modules.ts';
import { RECORDS } from './chapters/records.ts';
import { TRANSACTIONS } from './chapters/transactions.ts';
import { DIAGNOSIS } from './chapters/diagnosis.ts';
import { REPORTING } from './chapters/reporting.ts';
import { EVALUATIONS } from './chapters/evaluations.ts';
import { DOCUMENTATION } from './chapters/documentation.ts';
import { DASHBOARDS } from './chapters/dashboards.ts';
import { SETTINGS } from './chapters/settings.ts';
import { USERS } from './chapters/users.ts';
import { DEMONSTRATION } from './chapters/demonstration.ts';
import { NOTIFICATIONS } from './chapters/notifications.ts';
import { TROUBLESHOOTING } from './chapters/troubleshooting.ts';
import { SECURITY } from './chapters/security.ts';

export * from './model.ts';
export * from './glossary.ts';
export * from './screens.ts';

/** The manual's chapters, in their order (ADR-0082). The application and the PDF both draw this list. */
export const MANUAL: readonly ManualChapter[] = [ACCESSING, INTERFACE, NAVIGATING, ROLES, MODULES, RECORDS, TRANSACTIONS, DIAGNOSIS, REPORTING, EVALUATIONS, DOCUMENTATION, DASHBOARDS, SETTINGS, USERS, DEMONSTRATION, NOTIFICATIONS, TROUBLESHOOTING, SECURITY];

export const MANUAL_TITLE = 'Vantage user manual';

export const chapterById = (id: string | undefined): ManualChapter | undefined => MANUAL.find((c) => c.id === id);

/** Whom a chapter is written for, as one line: "everyone who uses Vantage" when it is every reader. */
export const readersLine = (readers: readonly ManualReader[]) => (EVERY_READER.every((r) => readers.includes(r))
  ? 'everyone who uses Vantage'
  : readers.map((r) => READER_LABELS[r]).join(', '));

/** Every workflow with the chapter and section it sits in, in reading order. */
export function workflowsOf(chapters: readonly ManualChapter[] = MANUAL): Array<{ chapter: ManualChapter; section: ManualSection; workflow: ManualWorkflow }> {
  return chapters.flatMap((chapter) => chapter.sections.flatMap((section) => (section.workflows ?? []).map((workflow) => ({ chapter, section, workflow }))));
}

/**
 * Every piece of a chapter's text, in the order a reader meets it: summary, then each section's title, paragraphs, points
 * and table, then its workflows part by part. A table row is one piece, since it is read across. The tests read this.
 */
export function textsOf(chapter: ManualChapter): string[] {
  const out: string[] = [chapter.title, chapter.summary];
  for (const s of chapter.sections) {
    out.push(s.title, ...s.paragraphs, ...(s.points ?? []));
    if (s.table) out.push(s.table.caption, s.table.columns.join(' '), ...s.table.rows.map((r) => r.join(' ')));
    for (const w of s.workflows ?? []) {
      out.push(w.title, w.purpose, w.when, ...w.needs, ...w.steps.map((st) => st.text), w.result, ...w.mistakes);
      for (const t of w.troubleshooting) out.push(t.problem, t.fix);
      out.push(w.permissions);
    }
  }
  return out;
}

/**
 * Each picture's number in its chapter, such as 1-3, by where it is shown: a section's own picture by the section's id,
 * a step's by its workflow's id and the step's place (`sign-in:1`). The page and the book number them the same way.
 */
export function figuresOf(chapter: ManualChapter): Map<string, string> {
  const out = new Map<string, string>();
  let n = 0;
  for (const s of chapter.sections) {
    if (s.screen) out.set(s.id, `${chapter.number}-${(n += 1)}`);
    for (const w of s.workflows ?? []) w.steps.forEach((st, i) => { if (st.screen) out.set(`${w.id}:${i}`, `${chapter.number}-${(n += 1)}`); });
  }
  return out;
}

/** The screens a chapter shows, in the order it shows them, each once. */
export function screensOf(chapter: ManualChapter): string[] {
  const ids: string[] = [];
  const add = (id?: string) => { if (id && !ids.includes(id)) ids.push(id); };
  for (const s of chapter.sections) {
    add(s.screen);
    for (const w of s.workflows ?? []) for (const st of w.steps) add(st.screen);
  }
  return ids;
}
