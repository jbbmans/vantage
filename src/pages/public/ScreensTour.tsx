import { useState } from 'react';
import { Tag } from './SampleScreens';
import type { Tone } from './landingCopy';

/**
 * The tour of six screens in the dark band (ADR-0063), on sample data a visitor can use: the tabs choose a screen, the
 * work queue's rows open their case, and Previous and Next walk the procedure's steps. It shows the application's dark
 * appearance. What animates is inert and hidden from assistive technology, and the words beside each screen say what it
 * shows.
 */

const TABS = [['today', 'Today'], ['queue', 'Work queue'], ['proc', 'Procedures'], ['log', 'Quick Log'], ['rec', 'Records'], ['rep', 'Report Studio']] as const;
type TabId = (typeof TABS)[number][0];

const TODAY: Array<[string, Tone, string, string]> = [
  ['Invoice on hold: research and correct', 'red', 'Overdue', 'Dec 9'],
  ['De-obligate an unsupported amount', 'pink', 'Second check', 'Dec 11'],
  ['2-Way UMT: PO open quantity below DCAS quantity', 'blue', 'Due soon', 'Dec 12'],
  ['Open commitment (OCMT): research and correct', 'green', 'In progress', 'Dec 15'],
  ['Q1 open balances report', 'gray', 'Draft', 'Dec 19'],
];

interface Case { title: string; area: string; ref: string; amount: string; due: string; status: string; tone: Tone; proc: string; step: string; held: string; evidence: string; next: string }
const QUEUE: Case[] = [
  { title: 'Invoice on hold: research and correct', area: 'Exceptions', ref: 'Invoice 7781', amount: '$940.00', due: 'Dec 9', status: 'Overdue', tone: 'red', proc: 'Invoice on hold, 11 steps', step: 'Step 3 of 11', held: 'You', evidence: '1 file', next: 'It is overdue, so it sits at the top of Today until it moves.' },
  { title: 'De-obligate an unsupported amount', area: 'Obligations', ref: 'Award 0117', amount: '$5,000.00', due: 'Dec 11', status: 'Second check', tone: 'pink', proc: 'De-obligation, 12 steps', step: 'Step 12 of 12', held: 'Cpl J. Park', evidence: '4 files', next: 'Cpl Park verified the outcome. A second person who may resolve work checks it and closes it.' },
  { title: '2-Way UMT: PO open quantity below DCAS quantity', area: 'Unmatched transactions', ref: 'Item 0004', amount: '$12,480.00', due: 'Dec 12', status: 'Due soon', tone: 'blue', proc: '2-Way UMT, 16 steps', step: 'Step 9: Record the funds check', held: 'You', evidence: '2 files', next: 'Next: Submit the modification. It stays locked until the funds check reads PASSED.' },
  { title: 'Open commitment (OCMT): research and correct', area: 'Open balances', ref: '18 lines', amount: '$3,215.40', due: 'Dec 15', status: 'In progress', tone: 'green', proc: 'OCMT research, 15 steps', step: 'Step 6 of 15', held: 'You', evidence: '3 files', next: 'Open the document to see the next cited step and what it needs.' },
  { title: 'Feeder-system reject (DTS or GCSS-MC)', area: 'Exceptions', ref: 'Voucher 2210', amount: '$1,106.25', due: 'Dec 18', status: 'Waiting on others', tone: 'yellow', proc: 'Feeder-system reject, 9 steps', step: 'Step 5 of 9', held: 'LCpl M. Reyes', evidence: '2 files', next: 'The document shows what it waits on and since when.' },
];

type Kind = 'research' | 'calculation' | 'decision' | 'action' | 'external' | 'control' | 'verification' | 'resolution';
const KIND: Record<Kind, [string, Tone]> = {
  research: ['Research', 'blue'], calculation: ['Calculation', 'green'], decision: ['Decision', 'pink'], action: ['Action', 'orange'],
  external: ['External', 'gray'], control: ['Control', 'yellow'], verification: ['Verification', 'green'], resolution: ['Resolution', 'gray'],
};

/** The 2-Way UMT's sixteen steps, shortened: what is done, its kind, where, what it waits on, and its gate. */
const STEPS: Array<[string, Kind, string, string?, string?]> = [
  ['Identify the item', 'research', 'In DAI'],
  ['Research the award and invoices', 'research', 'In DAI'],
  ['Record requisition funding', 'research', 'In DAI'],
  ['Calculate the candidate adjustment', 'calculation', 'In Vantage'],
  ['Decide on requisition funding', 'decision', 'In Vantage'],
  ['Amend the requisition', 'action', 'In DAI'],
  ['Amendment takes effect', 'external', 'In DAI', 'Approval'],
  ['Prepare the award modification', 'action', 'In DAI'],
  ['Record the funds check', 'control', 'In DAI'],
  ['Submit the modification', 'action', 'In DAI', 'Approval', 'Locked until the funds check reads PASSED'],
  ['Modification posted', 'external', 'In DAI', 'Posting'],
  ['Match the payment to the award (NON-1081)', 'action', 'In DAI', 'Posting'],
  ['Verify the invoice posted', 'verification', 'In DAI', 'The invoice'],
  ['Verify the payment shows matched in DAI', 'verification', 'In DAI', 'Posting'],
  ['Verify the line is gone from the next UMT report', 'verification', 'In DAI'],
  ['Resolve', 'resolution', 'In Vantage', undefined, 'Resolved by someone other than the verifier'],
];

const LOG_TAGS: Array<[Tone, string]> = [['gray', 'Date: Dec 9'], ['blue', 'Quantity: 18 lines'], ['green', 'Dollars: $3,215.40'], ['orange', 'System: DAI'], ['yellow', 'Category: Research'], ['pink', 'Area: Open balances']];
const EARLIER: Array<[string, string]> = [['Matched the payment for Award 0117', 'Dec 8'], ['Briefed the section lead on open balances', 'Dec 8'], ['Closed 4 travel-order lines after payment posted', 'Dec 7']];
const RECORDS: Array<[string, string]> = [
  ['Researched 18 OCMT lines in DAI', 'Dec 9 · Research · Open balances · 1 file'],
  ['Resolved 2-Way UMT for Item 0002', 'Dec 4 · Document closed · Unmatched transactions · 3 files'],
  ['Completed DAI funds control course', 'Nov 21 · Training · 6 hours'],
  ['Letter of appreciation', 'Nov 14 · Award · 1 file'],
];

function Desc({ title, text, more }: { title: string; text: string; more: string }) {
  return <div className="ps-tour-desc"><h3>{title}</h3><p>{text}</p><p>{more}</p></div>;
}

function TodayPanel() {
  return (
    <>
      <div className="ps-tour-shot">
        <div className="ps-d-bar">Finance section /<b>Today</b></div>
        <div className="ps-d-pad">
          <div className="ps-d-stats">
            <div><span>Needs you</span><b>7</b></div>
            <div><span>Overdue</span><b className="is-red">1</b></div>
            <div><span>Waiting on others</span><b>5</b></div>
            <div><span>Resolved this week</span><b className="is-green">14</b></div>
          </div>
          <div className="ps-d-sub">Needs you, in one order</div>
          <div className="ps-d-list">
            {TODAY.map(([title, tone, tag, due]) => <div key={title} className="ps-d-row"><span className="ps-d-row-t">{title}</span><Tag tone={tone}>{tag}</Tag><span className="ps-d-due">{due}</span></div>)}
          </div>
        </div>
      </div>
      <Desc title="Today" text="Everything waiting on you in one list and one order: overdue first, then questions and reviews asked of you, then what is due soon, then the work you hold, then drafts." more="Log activity sits at the top of every page, and in the bar at the foot of a phone’s screen. A leader’s Today opens on the section’s figures." />
    </>
  );
}

function QueuePanel({ row, onRow }: { row: number; onRow: (i: number) => void }) {
  const open = QUEUE[row] ?? QUEUE[0];
  return (
    <>
      <div className="ps-tour-shot is-split">
        <div className="ps-d-side">
          <div className="ps-d-bar">Work queue · imported from UMT and open-balance reports</div>
          {QUEUE.map((item, i) => (
            <button key={item.title} type="button" className="ps-d-pick" aria-pressed={i === row} onClick={() => onRow(i)}>
              <span className="ps-d-pick-t"><b>{item.title}</b><span>{item.area} · {item.ref}</span></span>
              <Tag tone={item.tone}>{item.status}</Tag>
            </button>
          ))}
        </div>
        <div className="ps-d-detail">
          <Tag tone={open.tone}>{open.status}</Tag>
          <b className="ps-d-h">{open.title}</b>
          <span className="ps-d-quiet">{open.ref} · {open.amount} · Due {open.due}</span>
          <dl className="ps-d-dl"><dt>Procedure</dt><dd>{open.proc}</dd><dt>Where it is</dt><dd>{open.step}</dd><dt>Held by</dt><dd>{open.held}</dd><dt>Evidence</dt><dd>{open.evidence}</dd></dl>
          <span className="ps-d-next">{open.next}</span>
        </div>
      </div>
      <Desc title="Work queue" text="Import the spreadsheet you already get. Each row becomes a work item, and the workbook itself is never changed." more="Claim open work or take what is assigned. Each item opens on its procedure, its evidence and who holds it. Choose a row to see it." />
    </>
  );
}

function ProcPanel({ step, onStep }: { step: number; onStep: (i: number) => void }) {
  const [title, kind, where, waits, gate] = STEPS[step] ?? STEPS[0];
  const [label, tone] = KIND[kind];
  const last = STEPS.length - 1;
  return (
    <>
      <div className="ps-tour-shot is-split">
        <div className="ps-d-side">
          <div className="ps-d-bar">2-Way UMT: PO open quantity below DCAS quantity</div>
          <div className="ps-d-scroll">
            {STEPS.map(([name, k], i) => (
              <button key={name} type="button" className="ps-d-pick is-step" aria-pressed={i === step} onClick={() => onStep(i)}>
                <span className="ps-d-n">{i + 1}</span><span className="ps-d-pick-t">{name}</span><Tag tone={KIND[k][1]}>{KIND[k][0]}</Tag>
              </button>
            ))}
          </div>
        </div>
        <div className="ps-d-detail">
          <div className="ps-d-split"><Tag tone={tone}>{label}</Tag><span className="ps-d-quiet">Step {step + 1} of {STEPS.length}</span></div>
          <span className="ps-d-progress"><span style={{ width: `${Math.round(((step + 1) / STEPS.length) * 100)}%` }} /></span>
          <b className="ps-d-h">{title}</b>
          <dl className="ps-d-dl is-narrow"><dt>Where</dt><dd>{where}</dd><dt>Waits on</dt><dd>{waits || 'Nothing'}</dd><dt>Gate</dt><dd>{gate || 'None on this step'}</dd></dl>
          <span className="ps-fill" />
          <div className="ps-d-actions">
            <button type="button" className="ps-btn ps-btn-band" onClick={() => onStep(Math.max(0, step - 1))} disabled={step === 0}>Previous step</button>
            <button type="button" className="ps-btn ps-btn-primary" onClick={() => onStep(Math.min(last, step + 1))} disabled={step === last}>Next step</button>
          </div>
        </div>
      </div>
      <Desc title="Twelve guided procedures" text="From the 2-Way UMT to closing out an award, every step is cited, with conditional branches, evidence gates and exact-cent calculations." more="The 2-Way UMT is a validated workflow, checked by a serving Financial Management Resource Analyst. Only a PASSED funds check lets you submit. Choose any step." />
    </>
  );
}

function LogPanel() {
  return (
    <>
      <div className="ps-tour-shot">
        <div className="ps-d-bar">Log activity · press N on any page</div>
        <div className="ps-d-pad">
          <div className="ps-d-input"><span className="ps-key ps-mono">N</span><span className="ps-typ ps-mono">Researched 18 OCMT lines in DAI, $3,215.40</span></div>
          <div className="ps-d-parsed" aria-hidden="true" inert>
            {LOG_TAGS.map(([tone, text], i) => <span key={text} className="ps-fi2" style={{ animationDelay: `${i * 0.15}s` }}><Tag tone={tone}>{text}</Tag></span>)}
            <span className="ps-d-saved ps-fi2" style={{ animationDelay: '0.9s' }}>Saved to your record. It counts toward your goals.</span>
          </div>
          <div className="ps-d-sub">Earlier this week</div>
          <div className="ps-d-list">
            {EARLIER.map(([what, when]) => <div key={what} className="ps-d-row"><span className="ps-d-row-t">{what} <span className="ps-d-quiet">· {when}</span></span></div>)}
          </div>
        </div>
      </div>
      <Desc title="Quick Log" text="Press N and write one sentence. Vantage reads the date, quantity, dollars, system, category and area." more="Entries wait on the device when you are offline and sync when you are back. They feed your goals, your record and your evaluation input." />
    </>
  );
}

function RecordsPanel() {
  return (
    <>
      <div className="ps-tour-shot">
        <div className="ps-d-bar">Records<span className="ps-fill" /><Tag tone="gray">Period: Oct to Dec</Tag><Tag tone="gray">Category: All</Tag><Tag tone="gray">Area: All</Tag></div>
        <div className="ps-d-pad ps-d-wrap">
          <div className="ps-d-list is-plain">{RECORDS.map(([what, detail]) => <div key={what} className="ps-d-entry"><b>{what}</b><span>{detail}</span></div>)}</div>
          <div className="ps-d-card">
            <div className="ps-d-split"><b>JEPES input</b><span className="ps-d-quiet">Drafted from your record</span></div>
            <span className="ps-d-draft">Researched and corrected open commitments across 18 lines, cleared an invoice hold and resolved four unmatched transactions, each closed on a verified outcome…</span>
            <span className="ps-d-progress is-green"><span className="ps-grow" style={{ width: '74%' }} /></span>
            <span className="ps-d-quiet">742 of 1,000 characters · FITREP allows 1,232</span>
          </div>
        </div>
      </div>
      <Desc title="Records and evaluation input" text="Filter by period, category and area, attach evidence, and restore from a 30-day recycle bin. Your JEPES or FITREP input is drafted from that record, within the limits." more="Readiness shows where you stand by JEPES pillar or FITREP attribute, beside readiness dates, courses and PME." />
    </>
  );
}

function ReportPanel() {
  return (
    <>
      <div className="ps-tour-shot is-split">
        <div className="ps-d-paper-wrap">
          <div className="ps-d-paper">
            <span className="ps-d-marking">CUI · sample handling marking</span>
            <b>Q1 open balances review</b>
            <span className="ps-d-paper-sub">Finance section · Revision 3 of 3</span>
            <span className="ps-d-paper-text">Open commitments fell from 31 lines to 18 this quarter. Four unmatched transactions were resolved on verified outcomes, and one invoice hold remains open.</span>
            <span className="ps-d-paper-table"><span>Open commitments</span><span>18 lines</span><span>Unmatched transactions resolved</span><span>4</span><span>Invoice holds open</span><span>1</span></span>
          </div>
        </div>
        <div className="ps-d-detail">
          <b>Revisions</b>
          <span className="ps-d-rev is-on">Revision 3 · today<small>Added the invoice hold</small></span>
          <span className="ps-d-rev">Revision 2 · Dec 5<small>Section lead’s edits</small></span>
          <span className="ps-d-rev">Revision 1 · Dec 1<small>First draft</small></span>
          <span className="ps-fill" />
          <b>Export</b>
          <span className="ps-d-chips"><Tag tone="gray">Text</Tag><Tag tone="gray">CSV</Tag><Tag tone="gray">PDF</Tag></span>
        </div>
      </div>
      <Desc title="Report Studio" text="Reports kept with their revisions, exported as text, CSV or PDF." more="Every PDF is tagged for screen readers, keeps its text inside its boxes, and carries its handling marking on every page." />
    </>
  );
}

/** The tabs and the screen they show. The case and the step chosen are kept while the visitor moves between tabs. */
export function ScreensTour() {
  const [tab, setTab] = useState<TabId>('today');
  const [row, setRow] = useState(0);
  const [step, setStep] = useState(8);
  return (
    <>
      <div className="ps-tabs" role="group" aria-label="Screens">
        {TABS.map(([id, label]) => <button key={id} type="button" className="ps-tab" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div className="ps-tour">
        {tab === 'today' && <TodayPanel />}
        {tab === 'queue' && <QueuePanel row={row} onRow={setRow} />}
        {tab === 'proc' && <ProcPanel step={step} onStep={setStep} />}
        {tab === 'log' && <LogPanel />}
        {tab === 'rec' && <RecordsPanel />}
        {tab === 'rep' && <ReportPanel />}
      </div>
    </>
  );
}
