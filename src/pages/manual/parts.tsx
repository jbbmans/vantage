import { Fragment } from 'react';
import { Table } from '@/components/common';
import {
  SCREEN_INDEX, WORKFLOW_PARTS, runsOf, type ManualChapter, type ManualSection, type ManualWorkflow,
} from '../../../shared/manual';

/** The manual's text as the page shows it: names on the screen in bold, values as they are typed in a fixed-width face. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {runsOf(text).map((r, i) => r.strong
        ? <strong key={i} className="font-semibold text-ink">{r.text}</strong>
        : r.code
          ? <code key={i} className="mono rounded bg-surface-2 px-1 py-px text-[0.92em] text-ink">{r.text}</code>
          : <Fragment key={i}>{r.text}</Fragment>)}
    </>
  );
}

/** A picture of the application, numbered as the printed manual numbers it. */
export function Screen({ id, number }: { id: string; number?: string }) {
  const s = SCREEN_INDEX.get(id);
  if (!s) return null;
  return (
    <figure className="my-3">
      <img src={`/manual/${s.file}`} alt={s.alt} width={1280} height={800} loading="lazy" decoding="async" className="h-auto w-full rounded-md border border-line bg-surface-2" />
      <figcaption className="mt-1.5 text-xs leading-relaxed text-ink-3">{number ? `Figure ${number}. ` : ''}{s.caption}</figcaption>
    </figure>
  );
}

function Part({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-2xs font-semibold uppercase tracking-wider text-ink-3 md:pt-0.5">{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

const bullets = 'list-disc space-y-1.5 pl-5 marker:text-ink-3';

/** One task in its eight parts, beside their names, as every task in the manual is written. */
export function Workflow({ w, figures }: { w: ManualWorkflow; figures: Map<string, string> }) {
  return (
    <article id={`w-${w.id}`} aria-labelledby={`w-${w.id}-title`} className="card scroll-mt-24 p-5">
      <h3 id={`w-${w.id}-title`} className="text-[0.9375rem] font-semibold leading-snug text-ink">{w.title}</h3>
      <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm leading-relaxed text-ink-2 md:grid-cols-[10.5rem_minmax(0,1fr)]">
        <Part name={WORKFLOW_PARTS.purpose}><p><Rich text={w.purpose} /></p></Part>
        <Part name={WORKFLOW_PARTS.when}><p><Rich text={w.when} /></p></Part>
        <Part name={WORKFLOW_PARTS.needs}><ul className={bullets}>{w.needs.map((n, i) => <li key={i}><Rich text={n} /></li>)}</ul></Part>
        <Part name={WORKFLOW_PARTS.steps}>
          <ol className="list-decimal space-y-2 pl-5 marker:font-semibold marker:text-ink">
            {w.steps.map((s, i) => <li key={i}><Rich text={s.text} />{s.screen && <Screen id={s.screen} number={figures.get(`${w.id}:${i}`)} />}</li>)}
          </ol>
        </Part>
        <Part name={WORKFLOW_PARTS.result}><p><Rich text={w.result} /></p></Part>
        <Part name={WORKFLOW_PARTS.mistakes}><ul className={bullets}>{w.mistakes.map((m, i) => <li key={i}><Rich text={m} /></li>)}</ul></Part>
        <Part name={WORKFLOW_PARTS.troubleshooting}>
          <ul className={bullets}>{w.troubleshooting.map((t, i) => <li key={i}><span className="font-semibold text-ink"><Rich text={t.problem} /></span> <Rich text={t.fix} /></li>)}</ul>
        </Part>
        <Part name={WORKFLOW_PARTS.permissions}><p><Rich text={w.permissions} /></p></Part>
      </dl>
    </article>
  );
}

/** A section of a chapter: what something is, the picture of it, its table, then the tasks it involves. */
export function Section({ chapter, section: s, n, figures }: { chapter: ManualChapter; section: ManualSection; n: number; figures: Map<string, string> }) {
  return (
    <section id={`s-${s.id}`} aria-labelledby={`s-${s.id}-title`} className="scroll-mt-24 space-y-3">
      <h2 id={`s-${s.id}-title`} className="text-lg font-semibold leading-snug text-ink">
        <span className="mono mr-2 text-accent">{chapter.number}.{n}</span>{s.title}
      </h2>
      {s.paragraphs.map((p, i) => <p key={i} className="max-w-[75ch] text-sm leading-relaxed text-ink-2"><Rich text={p} /></p>)}
      {s.points && <ul className={`${bullets} max-w-[75ch] text-sm leading-relaxed text-ink-2`}>{s.points.map((p, i) => <li key={i}><Rich text={p} /></li>)}</ul>}
      {s.screen && <Screen id={s.screen} number={figures.get(s.id)} />}
      {s.table && (
        <Table label={s.table.caption} showCaption minWidth={560} head={s.table.columns.map((c) => <th key={c} scope="col">{c}</th>)}>
          {s.table.rows.map((row, i) => <tr key={i}>{row.map((cell, k) => <td key={k} className={k === 0 ? 'font-medium text-ink' : 'text-ink-2'}><Rich text={cell} /></td>)}</tr>)}
        </Table>
      )}
      {s.workflows && <div className="space-y-4 pt-1">{s.workflows.map((w) => <Workflow key={w.id} w={w} figures={figures} />)}</div>}
    </section>
  );
}
