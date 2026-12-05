import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Crosshair, GraduationCap, X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { useTutorialPanel } from '@/components/tutorialPanel/useTutorialPanel';

export { findAnchor } from '@/components/tutorialPanel/spotlight';

/**
 * The tutorial being followed (ADR-0034). Not a dialog: it sits at the foot of the screen while the person does each
 * step in the application itself, and stays open from page to page. Every step is listed, so it is never a wizard: any
 * step can be opened, and the one in view says where it happens, takes you there and shows you the control.
 */
export default function TutorialPanel() {
  const state = useTutorialPanel();
  if (!state) return null;
  const {
    panel, uid, folded, setFolded, waiting, tutorial, steps, index, finished, heading, toggle, body, here, where, last, missing, said, move, close, finish, go,
    others, show,
  } = state;

  return (
    // A complementary landmark, not an <aside>: the rail's asides draw their focus ring in gold, which reads on navy only.
    <div ref={panel} role="complementary" aria-labelledby={`${uid}-title`} data-tutorial-panel="" data-folded={folded || undefined} data-waiting={(waiting && !finished) || undefined}
      className="tutorial-panel no-print card">
      <div className="flex items-start gap-2 border-b border-line px-4 pb-2.5 pt-3">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-accent-soft text-accent" aria-hidden><GraduationCap className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="eyebrow">{finished ? 'Tutorial finished' : `Tutorial · step ${index + 1} of ${steps.length}`}</p>
          <h2 id={`${uid}-title`} ref={heading} tabIndex={-1} className="truncate text-md font-semibold text-ink outline-none">{tutorial.title}</h2>
        </div>
        <Button ref={toggle} variant="ghost" size="icon-sm" aria-expanded={!folded} aria-controls={`${uid}-body`} onClick={() => setFolded((f) => !f)}
          aria-label={folded ? 'Show the tutorial’s steps' : 'Fold the tutorial down'}>
          {folded ? <ChevronUp className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close the tutorial" onClick={close}><X className="h-4 w-4" aria-hidden /></Button>
      </div>

      {waiting && !finished && <p className="border-b border-line bg-surface-2 px-4 py-2 text-xs text-ink-2">The tutorial waits while a window or menu is open. Finish or close it to go on.</p>}
      <div ref={body} id={`${uid}-body`} hidden={folded} className="tutorial-body">
        {finished ? (
          <div className="space-y-3 px-4 py-4 text-sm text-ink-2">
            <p className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-good" aria-hidden />You finished it. It stays in Help → Field guide, under Tutorials, to take again.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="default" onClick={close}>Close</Button>
              <Button size="sm" variant="ghost" asChild><Link to="/help#tutorials" onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); others(); }}>Other tutorials</Link></Button>
            </div>
          </div>
        ) : (
          <>
            <p className="px-4 pt-3 text-sm text-ink-2">{tutorial.outcome}</p>
            <ol className="px-2 py-2">
              {steps.map((s, i) => {
                const current = i === index;
                return (
                  <li key={s.title} aria-current={current ? 'step' : undefined} className={cn('rounded-sm', current && 'bg-surface-2')}>
                    <button type="button" onClick={() => move(i)} aria-expanded={current}
                      className="flex w-full items-start gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm">
                      <span className={cn('fig mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold', current ? 'bg-accent text-accent-ink' : 'bg-surface-3 text-ink-2')}>{i + 1}</span>
                      <span className={cn('min-w-0 flex-1', current ? 'font-semibold text-ink' : 'text-ink-2')}>{s.title}</span>
                    </button>
                    {current && (
                      <div className="space-y-2.5 pb-3 pl-[2.375rem] pr-2">
                        <p className="text-sm leading-relaxed text-ink-2">{s.body}</p>
                        {!here && where && <Button size="sm" variant="default" onClick={go}>Go to {where.name}<ArrowRight className="h-3.5 w-3.5" aria-hidden /></Button>}
                        {here && s.anchor && <Button size="sm" variant="default" onClick={() => void show(s, 1500)}><Crosshair className="h-3.5 w-3.5" aria-hidden />Show me</Button>}
                        {here && !s.anchor && <p className="text-xs text-ink-3">You are on this step’s page.</p>}
                        {!here && !where && <p className="text-xs text-ink-3">Open the page this step names from here.</p>}
                        {missing && <p className="text-xs text-warn">{missing}</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
              {/* Not disabled on the first step but marked so: a disabled button drops the focus it held (WCAG 2.4.3). */}
              <Button size="sm" variant="ghost" aria-disabled={index === 0 || undefined} className={cn(index === 0 && 'opacity-45')} onClick={() => { if (index > 0) move(index - 1); }}><ArrowLeft className="h-3.5 w-3.5" aria-hidden />Back</Button>
              {last
                ? <Button size="sm" variant="primary" onClick={finish}><Check className="h-3.5 w-3.5" aria-hidden />Finish</Button>
                : <Button size="sm" variant="primary" onClick={() => move(index + 1)}>Next<ArrowRight className="h-3.5 w-3.5" aria-hidden /></Button>}
            </div>
          </>
        )}
      </div>
      <p className="sr-only" aria-live="polite">{said}</p>
    </div>
  );
}
