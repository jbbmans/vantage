import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen, LifeBuoy, Search, X } from 'lucide-react';
import FindYourWay from '@/components/FindYourWay';
import TutorialList, { searchTutorials } from '@/components/TutorialList';
import { useTutorials } from '@/lib/tutorialContext';
import { PageHeader, Panel, Input, Button, EmptyState } from '@/components/ui/primitives';
import { useIdentity } from '@/lib/queries';
import { VERSION } from '@/lib/version';
import { searchHelp } from '@/config/help';
import { useParam } from '@/components/common';
import { QA, TopicGrid, TopicView, topicOf } from './help/Topics';

/**
 * The field guide: a search, the way to each page, the tutorials, then one line for each topic. A topic opens on its own
 * (?topic=), so the guide is read a topic at a time rather than as one long page.
 */
export default function Help() {
  const demo = Boolean(useIdentity().data?.demo);
  const navigate = useNavigate();
  const [q, setQ] = useParam('q');
  const [topicParam] = useParam('topic');
  const [query, setQuery] = useState(q);
  const searchRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => searchHelp(query), [query]);
  const tutorials = useTutorials();
  const offered = tutorials?.offered;
  const stepsOf = tutorials?.stepsOf;
  const lessons = useMemo(() => (stepsOf ? searchTutorials(query, offered ?? [], stepsOf) : []), [query, offered, stepsOf]);
  const searching = query.trim().length > 0;

  // Sent to the list of tutorials while a search is showing (a tutorial's Other tutorials): the search gives way to it.
  const { hash, key } = useLocation();
  const topic = topicOf(topicParam, hash);
  useEffect(() => { if (hash === '#tutorials') setQuery(''); }, [hash, key]);
  // The search goes into the address a moment after typing stops, when the address does not already say it, by
  // replacing the current history entry (which drops any #). The router lands a navigation in a transition, so a write
  // that fell due while one was on its way would replace the new entry before Help ever saw it: Other tutorials pressed
  // just then kept the search and lost #tutorials. So the write goes ahead only while the entry in the address is the
  // one this render holds (its key, so a second visit to the same address counts), and runs again once the next lands.
  useEffect(() => {
    if (query === q) return;
    const t = setTimeout(() => {
      const entry = window.history.state as { key?: string } | null;
      if ((entry?.key ?? 'default') !== key) return;
      setQ(query);
    }, 250);
    return () => clearTimeout(t);
  }, [query, q, setQ, key]);

  // An answer named in the address opens where it stands, in its topic.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const el = document.getElementById(id);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ block: 'start' });
  }, []);

  return (
    <div className="page page-narrow">
      <PageHeader eyebrow={topic ? 'Field guide' : 'Help'} title={topic ? topic.title : 'Field guide'} lede={topic ? topic.lede : 'How Vantage works, and where everything is.'}>
        {topic && <Button variant="ghost" asChild><Link to="/help"><ArrowLeft className="h-4 w-4" />All topics</Link></Button>}
        {!topic && <Button variant="ghost" onClick={() => searchRef.current?.focus()}><Search className="h-4 w-4" />Search</Button>}
        {!topic && <Button variant="ghost" asChild><Link to="/help/manual"><BookOpen className="h-4 w-4" aria-hidden />Manual</Link></Button>}
        {!demo && <Button variant="ghost" onClick={() => navigate('/support')}><LifeBuoy className="h-4 w-4" />Ask a person</Button>}
      </PageHeader>

      <div className="card mb-6 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input
            ref={searchRef}
            className="pl-9 pr-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the guide, for example “who can see my records”, “passkey”, “retention”"
            aria-label="Search the field guide"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {searching ? (
        <div className="space-y-4">
          <TutorialList only={lessons} />
          <Panel title={`${results.length} ${results.length === 1 ? 'answer' : 'answers'} for “${query.trim()}”`} bodyClassName="p-0">
            {results.length === 0
              ? <div className="p-4"><EmptyState title={lessons.length ? 'No answer matches that' : 'Nothing matches that'} description="Try a word somebody would say out loud: “share”, “delete”, “CAC”, “how many people”." /></div>
              : <div>{results.map((entry) => <QA key={entry.id} entry={entry} highlight />)}</div>}
          </Panel>
        </div>
      ) : topic ? (
        <TopicView topic={topic} />
      ) : (
        <div className="space-y-6">
          <FindYourWay />
          <TutorialList />
          <TopicGrid />
          {!demo && (
            <p className="px-1 text-sm text-ink-2">Still stuck? <Link className="link font-medium" to="/support">Ask a person</Link>, and see every answer in one place.</p>
          )}
          <p className="px-1 text-xs text-ink-3">Build {VERSION}</p>
        </div>
      )}
    </div>
  );
}
