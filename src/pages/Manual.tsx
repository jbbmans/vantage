import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, Download } from 'lucide-react';
import { Button, EmptyState, PageHeader, Panel } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { ACRONYMS, MANUAL, TERMS, WORKFLOW_PARTS, chapterById, figuresOf, readersLine, workflowsOf, type ManualChapter } from '../../shared/manual';
import { Rich, Section } from './manual/parts';

/**
 * Help → Manual (ADR-0082): the manual a chapter a page, with its contents, its glossary and the whole book as a PDF the
 * server draws from the same words. /help/manual is the contents, /help/manual/:chapter a chapter, and
 * /help/manual/glossary the glossary.
 */
export default function Manual() {
  const { chapter: id } = useParams();
  const { hash } = useLocation();
  // The router does not scroll to an anchor, so a link to a task (#w-sign-in) is followed here once the chapter is drawn.
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start' });
    else window.scrollTo({ top: 0 });
  }, [id, hash]);
  if (!id) return <Contents />;
  if (id === 'glossary') return <Glossary />;
  const chapter = chapterById(id);
  return chapter ? <Chapter chapter={chapter} /> : <Missing />;
}

function DownloadPdf() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try { toast.success(`Downloaded ${await api.downloadFile('/api/manual.pdf', 'vantage-manual.pdf')}.`); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };
  return <Button variant="primary" onClick={download} loading={busy}><Download className="h-4 w-4" aria-hidden />Download as PDF</Button>;
}

const tasksIn = (c: ManualChapter) => workflowsOf([c]).length;

function Contents() {
  return (
    <div className="page page-narrow space-y-4">
      <PageHeader eyebrow="Help" title="Manual" lede="How to use every part of Vantage, step by step. Each chapter says whom it is written for, and every task is written the same way.">
        <DownloadPdf />
      </PageHeader>
      <Panel title="Chapters" padded={false}>
        <ol className="divide-y divide-line">
          {MANUAL.map((c) => (
            <li key={c.id}>
              <Link to={`/help/manual/${c.id}`} className="group flex gap-4 px-5 py-4 hover:bg-surface-2 focus-visible:bg-surface-2">
                <span className="mono w-6 shrink-0 pt-px text-sm font-semibold text-accent" aria-hidden>{c.number}</span>
                <span className="min-w-0">
                  <span className="block font-semibold text-ink group-hover:underline"><span className="sr-only">Chapter {c.number}: </span>{c.title}</span>
                  <span className="mt-0.5 block text-sm leading-relaxed text-ink-2">{c.summary}</span>
                  <span className="mt-1 block text-xs text-ink-3">{tasksIn(c)} {tasksIn(c) === 1 ? 'task' : 'tasks'}, written for {readersLine(c.readers)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </Panel>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="How each task is written">
          <p className="text-sm leading-relaxed text-ink-2">Every task has the same eight parts, in this order. Buttons, fields and pages are named in bold, exactly as the screen shows them.</p>
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-ink-2">{Object.values(WORKFLOW_PARTS).map((p) => <li key={p}>{p}</li>)}</ol>
        </Panel>
        <Panel title="Glossary">
          <p className="text-sm leading-relaxed text-ink-2">Every acronym the manual uses, spelled out, and the words Vantage gives a meaning of its own.</p>
          <Button className="mt-3" asChild><Link to="/help/manual/glossary"><BookOpen className="h-4 w-4" aria-hidden />Open the glossary</Link></Button>
        </Panel>
      </div>
    </div>
  );
}

function Chapter({ chapter: c }: { chapter: ManualChapter }) {
  const figures = useMemo(() => figuresOf(c), [c]);
  const at = MANUAL.indexOf(c);
  const before = MANUAL[at - 1];
  const after = MANUAL[at + 1];
  return (
    <div className="page space-y-4">
      <PageHeader eyebrow={`Manual · Chapter ${c.number}`} title={c.title} lede={c.summary}>
        <Button variant="ghost" asChild><Link to="/help/manual"><ArrowLeft className="h-4 w-4" aria-hidden />All chapters</Link></Button>
        <DownloadPdf />
      </PageHeader>
      <p className="text-sm text-ink-3">Written for {readersLine(c.readers)}.</p>
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="min-w-0 max-w-4xl space-y-10">{c.sections.map((s, i) => <Section key={s.id} chapter={c} section={s} n={i + 1} figures={figures} />)}</div>
        <nav aria-label="In this chapter" className="hidden xl:block">
          <div className="sticky top-20 space-y-2 text-sm">
            <p className="text-2xs font-semibold uppercase tracking-wider text-ink-3">In this chapter</p>
            <ul className="space-y-1.5">
              {c.sections.map((s, i) => (
                <li key={s.id}>
                  <a href={`#s-${s.id}`} className="link">{c.number}.{i + 1} {s.title}</a>
                  {s.workflows && <ul className="mt-1 space-y-1 border-l border-line pl-3 text-xs">{s.workflows.map((w) => <li key={w.id}><a href={`#w-${w.id}`} className="text-ink-2 hover:text-ink hover:underline">{w.title}</a></li>)}</ul>}
                </li>
              ))}
            </ul>
          </div>
        </nav>
      </div>
      <nav aria-label="Chapters" className="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
        {before ? <Button variant="ghost" asChild><Link to={`/help/manual/${before.id}`}><ArrowLeft className="h-4 w-4" aria-hidden />{before.number}. {before.title}</Link></Button> : <span />}
        <Button variant="ghost" asChild>
          {after ? <Link to={`/help/manual/${after.id}`}>{after.number}. {after.title}<ArrowRight className="h-4 w-4" aria-hidden /></Link>
            : <Link to="/help/manual/glossary">Glossary<ArrowRight className="h-4 w-4" aria-hidden /></Link>}
        </Button>
      </nav>
    </div>
  );
}

function Glossary() {
  return (
    <div className="page page-narrow space-y-4">
      <PageHeader eyebrow="Manual" title="Glossary" lede="Every acronym the manual uses, spelled out, and the words Vantage gives a meaning of its own.">
        <Button variant="ghost" asChild><Link to="/help/manual"><ArrowLeft className="h-4 w-4" aria-hidden />All chapters</Link></Button>
      </PageHeader>
      <Panel title="Acronyms" padded={false}>
        <Table label="Acronyms" minWidth={560} head={<><th scope="col">Acronym</th><th scope="col">Stands for</th><th scope="col">Meaning</th></>}>
          {ACRONYMS.map((a) => <tr key={a.term}><td className="mono font-semibold text-ink">{a.term}</td><td className="text-ink">{a.expansion}</td><td className="text-ink-2"><Rich text={a.meaning} /></td></tr>)}
        </Table>
      </Panel>
      <Panel title="Terms" padded={false}>
        <Table label="Terms" minWidth={480} head={<><th scope="col">Term</th><th scope="col">Meaning</th></>}>
          {TERMS.map((t) => <tr key={t.term}><td className="font-semibold text-ink">{t.term}</td><td className="text-ink-2"><Rich text={t.meaning} /></td></tr>)}
        </Table>
      </Panel>
    </div>
  );
}

function Missing() {
  return (
    <div className="page page-narrow">
      <EmptyState icon={BookOpen} title="That chapter is not in the manual" description="It may have been renamed. The contents list every chapter." action={<Button asChild><Link to="/help/manual">All chapters</Link></Button>} />
    </div>
  );
}
