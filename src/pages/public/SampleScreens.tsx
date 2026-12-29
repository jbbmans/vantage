import type { ReactNode } from 'react';
import { MARK_PATHS } from '../../../shared/brand';
import type { Tone } from './landingCopy';

/**
 * The public page's pictures of the application (ADR-0063): the mark, the line icons, the tags, and the Today screen
 * under the hero. Every name, number and reference in a sample screen is made up, and the page says so beside it. What
 * moves is decoration: it sits in an inert part of the page, hidden from assistive technology, holds no heading or
 * paragraph, and stops when the device asks for reduced motion (PublicSite.css).
 */

export function Tag({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={className ? `ps-tag t-${tone} ${className}` : `ps-tag t-${tone}`}>{children}</span>;
}

/** The mark from shared/brand.ts in the page's own ink and blue, so it follows light and dark with the page. */
export function PublicMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="ps-mark" viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="ps-mark-v" d={MARK_PATHS.v} />
      <path className="ps-mark-sight" d={MARK_PATHS.sight} />
    </svg>
  );
}

const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-4-4',
  today: 'M4 17h16M7 17a5 5 0 0 1 10 0M12 5v3M5.6 9.6l1.8 1.8M18.4 9.6l-1.8 1.8',
  work: 'M4 13h4l2 3h4l2-3h4M4 13l2.5-7h11L20 13v6H4z',
  records: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6',
  people: 'M9 5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M3 20a6 6 0 0 1 12 0M16 5.5a3.5 3.5 0 0 1 0 6M18 15a6 6 0 0 1 3 5',
  training: 'M2.5 9.5L12 5l9.5 4.5L12 14zM6.5 11.5V16c3 2.5 8 2.5 11 0v-4.5',
  reports: 'M5 20V11M11 20V5M17 20v-6M3 20h18',
  check: 'M5 12l5 5 9-11',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  arrow: 'M5 12h14M13 6l6 6-6 6',
} as const;
export type GlyphName = keyof typeof PATHS;

/** A line icon on a 24-unit grid, drawn in the text's colour. */
export function Glyph({ name, size = 16, weight = 1.8 }: { name: GlyphName; size?: number; weight?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

// The menu's own groups, written out: src/config/nav.ts brings its icons with it, and this page must not load them. The
// labels are held to it, and the figures and panels below to Today's, in tests/server/landingPage.test.ts.
const SIDE: Array<[GlyphName, string]> = [
  ['today', 'Today'], ['work', 'Work'], ['records', 'Records'], ['people', 'Personnel'],
  ['training', 'Training & Development'], ['reports', 'Evaluations & Reports'],
];

interface Row { title: string; sub: string; tone: Tone; tag: string; due: string; amount: string; muted?: boolean }
const NEEDS: Row[] = [
  { title: 'Invoice on hold: research and correct', sub: 'Invoice 7781', tone: 'red', tag: 'Overdue', due: 'Dec 9', amount: '$940.00' },
  { title: 'De-obligate an unsupported amount', sub: 'Award 0117 · asks you for a second check', tone: 'pink', tag: 'Second check', due: 'Dec 11', amount: '$5,000.00' },
  { title: 'Open commitment (OCMT): research and correct', sub: '18 lines · you hold it', tone: 'green', tag: 'In progress', due: 'Dec 15', amount: '$3,215.40' },
  { title: 'Q1 open balances report', sub: 'Draft · Written report', tone: 'gray', tag: 'Draft', due: 'Dec 19', amount: 'Rev 2', muted: true },
];

function NeedsRow({ row }: { row: Row }) {
  return (
    <div className="ps-app-row">
      <span className="ps-app-row-t"><b>{row.title}</b><span>{row.sub}</span></span>
      <Tag tone={row.tone}>{row.tag}</Tag>
      <span className="ps-app-due">{row.due}</span>
      <span className={row.muted ? 'ps-app-amt is-muted' : 'ps-app-amt'}>{row.amount}</span>
    </div>
  );
}

/** The row the hero's case opens from: its tag turns from Due soon to Waits on posting as the case moves on. */
function MovingRow() {
  return (
    <div className="ps-app-row ps-row-hi">
      <span className="ps-app-row-t"><b>2-Way UMT: PO open quantity below DCAS quantity</b><span>Item 0004 · Award 0117</span></span>
      <span className="ps-swap ps-swap-end"><Tag tone="blue" className="ps-a3">Due soon</Tag><Tag tone="yellow" className="ps-b3">Waits on posting</Tag></span>
      <span className="ps-app-due">Dec 12</span>
      <span className="ps-app-amt">$12,480.00</span>
      <svg className="ps-cursor" width="20" height="20" viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.6L10 19z" /></svg>
    </div>
  );
}

/** What Today reads before the case moves on, and what it reads once the case waits on posting. */
function Moved({ from, to }: { from: string; to: string }) {
  return <span className="ps-swap"><span className="ps-a3">{from}</span><span className="ps-b3">{to}</span></span>;
}

function HeroSide() {
  return (
    <div className="ps-app-side">
      <div className="ps-app-org"><PublicMark size={24} /><span><b>Vantage</b><small>Finance section</small></span></div>
      {SIDE.map(([icon, label]) => <div key={label} className={label === 'Today' ? 'ps-app-nav is-on' : 'ps-app-nav'}><Glyph name={icon} />{label}</div>)}
      <div className="ps-app-me"><span className="ps-avatar">SR</span><span><b>Sgt Sam Rivera</b><small>Section lead</small></span></div>
    </div>
  );
}

function HeroPanel() {
  return (
    <>
      <div className="ps-app-panel">
        <div className="ps-app-split"><Tag tone="orange">Unmatched transactions</Tag><span className="ps-app-small">Step 9 of 16</span></div>
        <b className="ps-app-panel-title">2-Way UMT: PO open quantity below DCAS quantity</b>
        <span className="ps-app-small">Item 0004 · Award 0117 · $12,480.00</span>
        <span className="ps-app-progress"><span /></span>
        <div className="ps-app-steps">
          <div className="ps-app-step"><span className="ps-app-dot is-done"><Glyph name="check" size={12} weight={3} /></span><span className="ps-app-step-t"><b>Prepare the award modification</b><small>Step 8 · In DAI · Reference recorded</small></span></div>
          <div className="ps-app-step"><span className="ps-app-dot is-now" /><span className="ps-app-step-t"><b>Record the funds check</b><small>Step 9 · In DAI</small></span><span className="ps-swap ps-swap-end"><Tag tone="gray" className="ps-a1">Pending</Tag><Tag tone="green" className="ps-b1 is-strong">PASSED</Tag></span></div>
          <div className="ps-app-step"><span className="ps-swap"><span className="ps-app-dot is-locked ps-a2"><Glyph name="lock" size={12} weight={2.4} /></span><span className="ps-app-dot is-done ps-b2"><Glyph name="check" size={12} weight={3} /></span></span><span className="ps-app-step-t"><b>Submit the modification</b><small className="ps-swap"><span className="ps-a2">Step 10 · Locked until the funds check reads PASSED</span><span className="ps-b2 is-ok">Step 10 · Submitted for approval</span></small></span></div>
          <div className="ps-app-step"><span className="ps-app-dot is-later" /><span className="ps-app-step-t"><b>Modification posted</b><small>Step 11 · In DAI</small></span><Tag tone="yellow">Waits on posting</Tag></div>
        </div>
        <span className="ps-app-foot">Evidence: 2 files · Closes on a verified outcome, resolved by someone other than the verifier</span>
      </div>
      <div className="ps-app-toast">Submitted for approval. Step 11 waits on posting.</div>
    </>
  );
}

/**
 * Today, as a section lead sees it, under the hero: the section's figures, then what needs the lead. It plays a case on a twelve-second loop: the pointer opens the
 * 2-Way UMT row, its procedure slides in, the funds check reads PASSED, the modification is submitted, and the row's tag
 * changes. It is a picture: inert, hidden from assistive technology, and described in its caption.
 */
export function HeroScreen() {
  return (
    <figure className="ps-shot">
      <div className="ps-shot-frame" aria-hidden="true" inert>
        <div className="ps-shot-bar"><i /><i /><i /><span className="ps-mono">vantage.example.mil/today</span></div>
        <div className="ps-shot-body">
          <HeroSide />
          <div className="ps-app-main">
            <div className="ps-app-top"><span className="ps-app-quiet">Finance section</span><span className="ps-app-quiet">/</span><span>Today</span><span className="ps-fill" /><span className="ps-app-find"><Glyph name="search" size={14} />Search work, records, reference…</span><span className="ps-app-log">Log activity</span></div>
            <div className="ps-app-page">
              <div className="ps-app-title"><span className="ps-app-icon"><Glyph name="today" size={22} /></span><span><b>Today</b><small><Moved from="7 things need you, 1 of them overdue." to="6 things need you, 1 of them overdue. 1 is waiting on someone else." /></small></span></div>
              <div className="ps-app-head is-section"><b>Finance section</b><span>Full workload</span></div>
              <div className="ps-app-stats">
                <div><span>Unassigned</span><b>4</b><small>open to claim or assign</small></div>
                <div><span>Overdue</span><b className="is-red">1</b><small>past due and still open</small></div>
                <div><span>Blocked</span><b>1</b><small>something is in the way</small></div>
                <div><span>Waiting</span><b><Moved from="5" to="6" /></b><small><Moved from="3 approval, 2 posting" to="3 approval, 3 posting" /></small></div>
              </div>
              <div className="ps-app-cols">
                <div className="ps-app-list">
                  <div className="ps-app-head"><b>Needs you</b><span>In the order to take it</span></div>
                  <NeedsRow row={NEEDS[0]} />
                  <NeedsRow row={NEEDS[1]} />
                  <MovingRow />
                  <NeedsRow row={NEEDS[2]} />
                  <NeedsRow row={NEEDS[3]} />
                </div>
                <div className="ps-app-aside">
                  <div>
                    <div className="ps-app-head"><b>Since you last looked</b></div>
                    <div className="ps-app-entry">J. Park handed you work<small>Award 0117 · 2h ago</small></div>
                    <div className="ps-app-entry">M. Reyes mentioned you<small>Voucher 2210 · 1d ago</small></div>
                  </div>
                  <div>
                    <div className="ps-app-head"><b>Pick up where you left off</b></div>
                    <div className="ps-app-entry">Open commitment (OCMT): research and correct<small>document</small></div>
                    <div className="ps-app-entry">Researched 18 OCMT lines in DAI<small>entry</small></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <HeroPanel />
        </div>
      </div>
      <figcaption className="ps-shot-note">Sample data. A document opens, its funds check passes, and the modification goes for approval.</figcaption>
    </figure>
  );
}
