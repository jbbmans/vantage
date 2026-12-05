import { Copy } from 'lucide-react';
import { Button, Panel, EmptyState } from '@/components/ui/primitives';
import { notShown } from '../../../shared/bullets';
import type { Report } from '../../../shared/api/misc';

export function BulletPackage({ report, pkgText, copy }: { report: Report; pkgText: string; copy: (text: string, what: string) => Promise<void> }) {
  return (
    <Panel title="Bullet package" subtitle={`${report.pkg.reduce((n, g) => n + g.bullets.length, 0)} bullets across ${report.pkg.length} areas`} action={<Button size="sm" variant="ghost" onClick={() => copy(pkgText, 'Package')}><Copy className="h-3.5 w-3.5" />Copy all</Button>}>
      {!report.pkg.some((g: { count: number }) => g.count) ? <EmptyState title="Nothing to package" description="Log entries with a result and a number; those make the cut." /> : (
        <div className="space-y-5">{report.pkg.map((g) => (
          <section key={g.area}><h3 className="mb-2 flex items-center justify-between text-md font-semibold text-ink">{g.area}<span className="fig text-xs font-normal text-ink-3">{g.count} entries · top {g.bullets.length}</span></h3>
            <ul className="space-y-1.5">{g.bullets.map((b, i) => <li key={i} className="group flex items-start gap-2 rounded-md border border-line px-3 py-2 font-mono text-xs leading-relaxed text-ink"><span className="flex-1">{b.text}</span><Button variant="ghost" size="icon-xs" onClick={() => copy(b.text, 'Bullet')} className="-my-0.5 text-ink-3 transition-opacity hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100" aria-label={`Copy bullet ${i + 1} of ${g.area}`}><Copy className="h-3.5 w-3.5" /></Button></li>)}</ul>
            {/* What the limit leaves out, said once after the bullets. */}
            {g.rollup && <p className="mt-2 rounded-md bg-accent-soft/50 px-3 py-2 text-sm text-ink">{g.rollup}</p>}
            {notShown(g) && <p className="mt-1.5 text-xs text-ink-3">{notShown(g)}</p>}
            {g.held?.length > 0 && (
              <div className="mt-2 rounded-md border border-dashed border-line px-3 py-2 text-xs text-ink-3">
                <p className="mb-1 font-medium text-ink-2">Held back from the input</p>
                <ul className="space-y-1">{g.held.map((h: { key: string; text: string; reason: string }) => <li key={h.key}><span className="text-ink-2">{h.text}</span> {h.reason}</li>)}</ul>
              </div>
            )}
          </section>
        ))}</div>
      )}
    </Panel>
  );
}
