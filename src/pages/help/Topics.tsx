import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Panel, Kbd } from '@/components/ui/primitives';
import { dollarSumRule } from '../../../shared/constants';
import { useMetrics } from '@/lib/queries';
import { shortcutLabel } from '@/lib/keyboard';
import { useNav } from '@/lib/useNav';
import { HELP, type Answer } from '@/config/help';
import { placeName } from '@/config/nav';
import { VIDEOS, videosByTopic, type VideoSlot } from '@/config/videos';
import VideoSlotCard from '@/components/VideoSlot';
import { cn } from '@/lib/utils';
import { ReferencesPanel } from './ReferencesPanel';

export interface Topic { id: string; title: string; lede: string; answers?: number }

/** Each section of answers, then what is not an answer: the keys, the films and the sources. */
export const TOPICS: Topic[] = [
  ...HELP.map((s) => ({ id: s.id, title: s.title, lede: s.lede, answers: s.answers.length })),
  { id: 'keyboard', title: 'Keyboard', lede: 'Shortcuts that work from any screen.' },
  { id: 'walkthroughs', title: 'Walkthroughs', lede: 'Short videos of Vantage at work, with invented data.' },
  { id: 'references', title: 'References', lede: 'Where the evaluation rules come from.' },
];

/**
 * The topic an address opens: its ?topic=, or a #hash that names a topic or one of its answers, so a link written to
 * the one long page Help used to be still lands on what it named.
 */
export function topicOf(param: string, hash: string): Topic | undefined {
  const id = hash.replace(/^#/, '');
  const named = TOPICS.find((t) => t.id === param) ?? TOPICS.find((t) => t.id === id);
  if (named) return named;
  const section = id.startsWith('q-') ? HELP.find((s) => s.answers.some((a) => `q-${a.id}` === id)) : undefined;
  return section && TOPICS.find((t) => t.id === section.id);
}

export function QA({ entry, highlight }: { entry: Answer; highlight?: boolean }) {
  return (
    <details id={`q-${entry.id}`} className={cn('group border-b border-line last:border-0', highlight && 'bg-accent-soft/40')}>
      <summary className="tap flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-md font-medium text-ink hover:bg-surface-2">
        {entry.q}
        <span aria-hidden className="shrink-0 text-ink-3 transition-transform group-open:rotate-45">+</span>
      </summary>
      <div className="space-y-2 px-4 pb-4 text-sm leading-relaxed text-ink-2">
        {entry.a.map((p) => <p key={p}>{p}</p>)}
      </div>
    </details>
  );
}

/** Every topic, one line each, in place of the one long page. */
export function TopicGrid({ except, title = 'Topics' }: { except?: string; title?: string }) {
  const shown = TOPICS.filter((t) => t.id !== except);
  return (
    <section aria-labelledby="help-topics">
      <h2 id="help-topics" className="mb-2 px-1 text-md font-semibold text-ink">{title}</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {shown.map((t) => (
          <li key={t.id}>
            <Link to={`/help?topic=${t.id}`} className="card card-hover flex h-full items-start justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="block font-medium text-ink">{t.title}</span>
                <span className="mt-0.5 block text-sm text-ink-3">{t.lede}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 pt-0.5 text-xs text-ink-3">
                {t.answers ? `${t.answers} answers` : null}<ChevronRight className="h-3.5 w-3.5" aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TheIdea() {
  const cfg = useMetrics();
  return (
    <Panel title="The idea">
      <div className="prose-tight space-y-2 text-sm leading-relaxed text-ink-2">
        <p>Every evaluation you will ever get is written from whatever is in front of the writer at the time. Vantage keeps the evidence: dated, quantified accomplishments with an outcome. When a JEPES or FITREP comes due, <Link to="/reports/analysis" className="link">{placeName('/reports/analysis')}</Link> turns them into a narrative and a bullet package, with a PDF you can hand over, and <Link to="/reports" className="link">{placeName('/reports')}</Link> builds a report from the records it cites.</p>
        <p>Write entries the way you would say them out loud: <em>“Reconciled 30 ULOs totaling $1,118.38 in DAI yesterday.”</em> Press <Kbd>N</Kbd> anywhere and Vantage pulls out the date, the quantity, the dollars, and a likely evaluation area. You confirm and save. On a phone with no signal, entries queue and sync later.</p>
        <p><strong className="text-ink">{cfg.currency_label}, typed.</strong> {dollarSumRule(cfg)}</p>
      </div>
    </Panel>
  );
}

function Keys() {
  // The G keys this person has, read from the menu they see, so the line never names a page they cannot open.
  const { groups, visibleNav } = useNav();
  const letters = [...new Set([...visibleNav.filter((p) => p.key).map((p) => p.key!), ...groups.map((g) => g.key)])].map((k) => k.toUpperCase());
  const shortcuts: Array<[string, string]> = [
    ['N', 'Log activity, from anywhere'],
    [`${shortcutLabel('K')} or /`, 'Search and jump'],
    [shortcutLabel('Z'), 'Undo, while a message offers it'],
    ['G then a letter', `Go to a page. Yours are ${letters.join(', ')}; ? says where each goes`],
    ['?', 'The shortcut list'],
    [shortcutLabel('Enter'), 'Save the open form'],
    ['Esc', 'Close a dialog'],
  ];
  return (
    <div className="card p-4">
      <dl className="grid gap-2 sm:grid-cols-2">
        {shortcuts.map(([key, what]) => (
          <div key={key} className="flex items-baseline gap-3">
            <dt className="shrink-0"><Kbd>{key}</Kbd></dt>
            <dd className="text-sm text-ink-2">{what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Films() {
  const unrecorded = VIDEOS.filter((v) => !v.src).length;
  return (
    <div className="space-y-3">
      <p className="px-1 text-sm text-ink-2">
        {unrecorded === VIDEOS.length ? `${VIDEOS.length} walkthroughs are planned and none are recorded yet.` : unrecorded === 0 ? `All ${VIDEOS.length} recorded.` : `${VIDEOS.length - unrecorded} of ${VIDEOS.length} recorded.`}
        {' '}There is no narration: everything a video says is on screen.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {VIDEOS.map((slot) => <VideoSlotCard key={slot.id} slot={slot} />)}
      </div>
    </div>
  );
}

/** One topic: its answers and its films, or the keys, the films or the sources; then the way to the others. */
export function TopicView({ topic }: { topic: Topic }) {
  const section = HELP.find((s) => s.id === topic.id);
  const videos = section ? videosByTopic(section.topic) : [];
  return (
    <div className="space-y-6">
      {section && (
        // The section keeps the id it had on the one long page, so a link or a test that names it still finds it.
        <div id={section.id} className="space-y-4">
          {section.id === 'start' && <TheIdea />}
          <div className="card">{section.answers.map((entry) => <QA key={entry.id} entry={entry} />)}</div>
          {videos.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{videos.map((slot: VideoSlot) => <VideoSlotCard key={slot.id} slot={slot} />)}</div>}
        </div>
      )}
      {topic.id === 'keyboard' && <Keys />}
      {topic.id === 'walkthroughs' && <Films />}
      {topic.id === 'references' && <ReferencesPanel />}
      <TopicGrid except={topic.id} title="Other topics" />
    </div>
  );
}
