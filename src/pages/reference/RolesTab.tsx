import { ChevronRight, KeyRound } from 'lucide-react';
import {
  AUTHORITY_FACTS, PROCUREMENT_PEOPLE, COMPTROLLER_GROUPS, COMPTROLLER_OFFICE, DAI_RESPONSIBILITIES, SPECIAL_ROLES, SEPARATION_OF_DUTIES, ROLE_RECORD_FIELDS,
  MISSION, MAGTF, ORG_MODEL, GROUND_UNITS, STAFF_SECTIONS, ORG_NOTE,
} from '../../../shared/fmra';
import { Bullets, DataTable, Note, Section } from './blocks';

export function RolesTab() {
  return (
    <div className="space-y-5">
      <Section title="Four facts that look alike" lede="A job title does not establish every permission a transaction needs. A person, and any tool, should keep these apart." cite={SEPARATION_OF_DUTIES.cite}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {AUTHORITY_FACTS.map((f) => <div key={f.key} className="rounded-xl bg-surface-2/70 p-4 ring-1 ring-inset ring-line"><KeyRound className="h-4 w-4 text-accent" aria-hidden /><p className="mt-2 text-sm font-semibold text-ink">{f.label}</p><p className="mt-1 text-xs leading-relaxed text-ink-2">{f.meaning}</p></div>)}
        </div>
      </Section>
      <Section title="DAI responsibilities" lede="The book’s role labels and typical users, not a determination of anybody’s current access." cite={{ chapter: '4.3', pages: '59-64' }}>
        <DataTable label="DAI responsibilities" head={['Responsibility', 'Capability', 'Typical user', '']} minWidth={760}
          rows={DAI_RESPONSIBILITIES.map((r) => [r.name, <span key={r.key}>{r.capability}{r.note && <span className="mt-1 block text-xs text-warn">{r.note}</span>}</span>, r.typical, r.writes ? <span key="w" className="chip bg-warn/10 text-warn">changes records</span> : <span key="r" className="chip">read only</span>])} />
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Separation of duties" lede={SEPARATION_OF_DUTIES.definition}>
          <Bullets items={SEPARATION_OF_DUTIES.rules} />
          <p className="mt-3 text-xs text-ink-3">{SEPARATION_OF_DUTIES.access}</p>
          <p className="eyebrow mb-2 mt-5">A useful role record keeps</p>
          <div className="flex flex-wrap gap-1.5">{ROLE_RECORD_FIELDS.map((f) => <span key={f} className="chip">{f}</span>)}</div>
        </Section>
        <Section title="Certifier and proxy">
          <div className="space-y-4">{SPECIAL_ROLES.map((r) => <div key={r.key}><p className="text-sm font-semibold text-ink">{r.name}</p><p className="mt-1 text-sm text-ink-2">{r.meaning}</p><div className="mt-2"><Note tone="warn">{r.rule}</Note></div></div>)}</div>
        </Section>
      </div>
      <Section title="People in the procurement chain" cite={{ chapter: '1.3', pages: '7-10' }}>
        <DataTable label="People in the procurement chain" head={['Person or billet', 'Responsibility']} rows={PROCUREMENT_PEOPLE.map((p) => [p.who, p.does])} />
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="The comptroller organization" lede={COMPTROLLER_OFFICE.mission} cite={COMPTROLLER_OFFICE.cite}>
          <div className="space-y-2.5">{COMPTROLLER_GROUPS.map((g) => <div key={g.title} className="rounded-xl p-3.5 ring-1 ring-inset ring-line"><p className="text-sm font-semibold text-ink">{g.title}</p><p className="font-mono text-2xs text-ink-3">{g.mos}</p><p className="mt-1 text-xs text-ink-2">{g.focus}</p></div>)}</div>
          <p className="eyebrow mb-2 mt-4">Accounting work</p>
          <div className="flex flex-wrap gap-1.5">{COMPTROLLER_OFFICE.accountingWork.map((w) => <span key={w} className="chip">{w}</span>)}</div>
          <p className="mt-3 text-xs text-ink-3">{COMPTROLLER_OFFICE.staffingNote}</p>
        </Section>
        <Section title="The operating environment" lede={MISSION} cite={ORG_MODEL.cite}>
          <div className="grid grid-cols-2 gap-2">{MAGTF.map((e) => <div key={e.key} className="rounded-lg bg-surface-2/70 px-3 py-2 ring-1 ring-inset ring-line"><span className="font-mono text-xs font-semibold text-accent">{e.key}</span> <span className="text-xs font-medium text-ink">{e.name}</span><p className="text-2xs text-ink-2">{e.function}</p></div>)}</div>
          <p className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">{ORG_MODEL.chain.map((c, i) => <span key={c} className="flex items-center gap-1.5"><span className="chip">{c}</span>{i < ORG_MODEL.chain.length - 1 && <ChevronRight className="h-3 w-3 text-ink-3" aria-hidden />}</span>)}</p>
          <p className="mt-2 text-xs text-ink-3">{ORG_MODEL.note}</p>
          <details className="mt-3 rounded-xl ring-1 ring-inset ring-line">
            <summary className="cursor-pointer px-3.5 py-2.5 text-sm font-medium text-ink">Formations and staff sections</summary>
            <div className="space-y-3 px-3.5 pb-3.5 text-xs text-ink-2">
              <p>{ORG_MODEL.mef}</p><p>{ORG_MODEL.usingUnits}</p>
              {GROUND_UNITS.map((u) => <p key={u.unit}><span className="font-medium text-ink">{u.unit}</span> ({u.led}). {u.detail}</p>)}
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">{STAFF_SECTIONS.map((s) => <p key={s.key}><span className="font-mono font-semibold text-ink">{s.key}</span> {s.function}</p>)}</div>
              <p className="text-warn">{ORG_NOTE.text}</p>
            </div>
          </details>
        </Section>
      </div>
    </div>
  );
}
