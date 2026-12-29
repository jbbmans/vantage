import type { ReactNode } from 'react';
import { Glyph, Tag } from './SampleScreens';
import type { FactIconKind, FeatureArtKind, RoleArtKind, Tone } from './landingCopy';

/**
 * The small pictures beside the words (ADR-0063): one for each feature card, each audience and each security fact, and
 * the drawings in the hero and the security band. They are decoration, so each is hidden from assistive technology,
 * and the feature pictures, which move, are inert as well. Their colours are the page's tokens, so they follow light and
 * dark with it.
 */

const later = (seconds: number) => ({ animationDelay: `${seconds}s` });

const CHECKS = ['Identify the item', 'Research the award and invoices', 'Record requisition funding', 'Calculate the candidate adjustment'];
const BARS: Array<[string, boolean]> = [['Commitment', true], ['Obligation', true], ['Delivered', true], ['Paid', false]];
const PARSED: Array<[Tone, string]> = [['gray', 'Dec 9'], ['blue', '18 lines'], ['green', '$3,215.40'], ['orange', 'DAI'], ['pink', 'Open balances']];

const ART: Record<FeatureArtKind, ReactNode> = {
  today: (
    <>
      <span className="ps-art-card ps-dn">2-Way UMT<Tag tone="blue">Due soon</Tag></span>
      <span className="ps-art-card ps-up">Invoice on hold<Tag tone="red">Overdue</Tag></span>
      <span className="ps-art-card">Q1 report<Tag tone="gray">Draft</Tag></span>
    </>
  ),
  queue: (
    <>
      <span className="ps-art-sheet">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</span>
      <span className="ps-art-arrow"><Glyph name="arrow" size={20} weight={2} /></span>
      <span className="ps-art-items">{[1, 2, 3].map((n) => <span key={n} className="ps-fio" style={later(0.2 + (n - 1) * 0.3)}>Work item · Line {n}</span>)}</span>
    </>
  ),
  procedures: (
    <>
      {CHECKS.map((step, i) => (
        <span key={step} className="ps-art-check">
          <svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path className="ps-chk" pathLength={1} d="M7.5 12.5l3 3 6-7" style={later(i * 0.5)} /></svg>
          {step}
        </span>
      ))}
    </>
  ),
  gates: (
    <>
      <svg className="ps-art-lock" width="56" height="64" viewBox="0 0 56 64"><path className="ps-shk" d="M16 30V20a12 12 0 0 1 24 0v10" /><rect x="8" y="30" width="40" height="30" rx="6" /><path d="M28 41v8" /></svg>
      <span className="ps-art-gate"><b>Funds check</b><span className="ps-swap"><Tag tone="gray" className="ps-a6">Pending</Tag><Tag tone="green" className="ps-b6 is-strong">PASSED</Tag></span><span className="ps-art-quiet">Then you may submit</span></span>
    </>
  ),
  balance: (
    <>
      {BARS.map(([label, full], i) => (
        <span key={label} className="ps-art-bar"><span>{label}</span><span className="ps-art-track">{full && <span className="ps-grow" style={later(i * 0.2)} />}</span></span>
      ))}
      <span className="ps-fio ps-art-reading" style={later(1.2)}><Tag tone="yellow" className="is-strong">Reading: DOU, delivered and unpaid</Tag></span>
    </>
  ),
  log: (
    <>
      <span className="ps-art-input"><span className="ps-key ps-mono">N</span><span className="ps-typ ps-mono">Researched 18 OCMT lines in DAI, $3,215.40</span></span>
      <span className="ps-art-chips">{PARSED.map(([tone, text], i) => <span key={text} className="ps-fi2" style={later(i * 0.1)}><Tag tone={tone}>{text}</Tag></span>)}</span>
    </>
  ),
  eval: (
    <>
      <span className="ps-art-split"><b>JEPES input</b><span className="ps-art-quiet">From your record</span></span>
      <span className="ps-art-line" /><span className="ps-art-line" /><span className="ps-art-line" />
      <span className="ps-art-track is-tall"><span className="ps-grow is-green" /></span>
      <span className="ps-art-quiet">742 of 1,000 characters</span>
    </>
  ),
  reports: (
    <>
      <span className="ps-art-doc"><i /><i /><i /><i /><i /></span>
      <span className="ps-art-revs">
        {['Rev 1', 'Rev 2', 'Rev 3'].map((rev, i) => <span key={rev} className="ps-fio" style={later(i * 0.4)}><Tag tone="pink">{rev}</Tag></span>)}
        <span className="ps-fio" style={later(1.2)}><Tag tone="gray">Text</Tag></span>
      </span>
    </>
  ),
};

/** A feature card's picture of the feature working, on a short loop. */
export function FeatureArt({ kind }: { kind: FeatureArtKind }) {
  return <div className={`ps-art ps-art-${kind}`} aria-hidden="true" inert>{ART[kind]}</div>;
}

const ROLE_ART: Record<RoleArtKind, ReactNode> = {
  analyst: <><circle className="f-blue" cx="20" cy="13" r="6" /><path className="f-blue" d="M8 33c1.5-6 6-9 12-9s10.5 3 12 9z" /></>,
  leads: <><circle className="f-green" cx="14" cy="14" r="5" /><circle className="f-green" cx="27" cy="15" r="4.5" /><path d="M4 32c1-5.5 4.5-8 10-8s9 2.5 10 8zM22 24.5c1.5-.4 3-.5 5-.5 4.5 0 8 2.5 9 8h-10" /></>,
  admin: <><rect className="f-orange" x="7" y="6" width="26" height="9" rx="2" /><rect className="f-orange" x="7" y="18" width="26" height="9" rx="2" /><path d="M12 10.5h.01M12 22.5h.01M20 31v3M14 34h12" /></>,
};

export function RoleArt({ kind }: { kind: RoleArtKind }) {
  return <svg className="ps-line-art" aria-hidden="true" focusable="false" width="40" height="40" viewBox="0 0 40 40">{ROLE_ART[kind]}</svg>;
}

const FACT_ART: Record<FactIconKind, ReactNode> = {
  signin: <><rect className="f-blue" x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h4v4H7zM14 11h4M14 14h3" /></>,
  sessions: <><circle className="f-yellow" cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M9 2h6" /></>,
  consent: <><path className="f-green" d="M6 3h8l4 4v14H6z" /><path d="M9 13l2 2 4-4" /></>,
  stepup: <><rect className="f-orange" x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  audit: <><rect className="f-pink" x="2" y="8" width="9" height="8" rx="4" /><rect className="f-pink" x="13" y="8" width="9" height="8" rx="4" /><path d="M9 12h6" /></>,
  uploads: <><path className="f-blue" d="M6 3h8l4 4v14H6z" /><path d="M4 12h16" /></>,
  boundaries: <><rect className="f-gray" x="3" y="3" width="8" height="8" rx="1.5" /><rect className="f-gray" x="13" y="3" width="8" height="8" rx="1.5" /><rect className="f-gray" x="3" y="13" width="8" height="8" rx="1.5" /><rect className="f-green" x="13" y="13" width="8" height="8" rx="1.5" /></>,
  hosting: <><rect className="f-orange" x="4" y="4" width="16" height="7" rx="1.5" /><rect className="f-orange" x="4" y="13" width="16" height="7" rx="1.5" /><path d="M8 7.5h.01M8 16.5h.01" /></>,
};

export function FactIcon({ kind }: { kind: FactIconKind }) {
  return <svg className="ps-line-art is-fact" aria-hidden="true" focusable="false" width="24" height="24" viewBox="0 0 24 24">{FACT_ART[kind]}</svg>;
}

/** The hero's drawing: an open ledger with a line checked off and a pencil, under the mark's blue sight. */
export function HeroArt() {
  return (
    <svg className="ps-hero-art" aria-hidden="true" focusable="false" width="260" height="190" viewBox="0 0 260 190">
      <path className="f-sight" d="M128 22L140 36L128 50L116 36Z" />
      <g className="ps-line-art is-wide">
        <path className="f-page" d="M30 66C62 56 96 58 128 72L128 168C98 156 64 154 30 162Z" />
        <path className="f-page" d="M128 72C160 58 196 56 228 66L228 162C194 154 160 156 128 168Z" />
        <path className="f-yellow no-stroke" d="M140 100C162 94 186 92 212 96L212 110C186 106 162 108 140 114Z" />
        <path d="M26 166C64 158 100 162 128 176C156 162 192 158 232 166" />
        <path d="M44 88C70 82 94 84 116 92M44 106C70 100 94 102 116 110M44 124C70 118 94 120 116 128M44 142C64 137 82 137 96 141" />
        <path d="M142 88C166 80 190 78 214 82M142 106C166 98 190 96 214 100M142 124C166 116 190 114 214 118" />
        <path className="s-green" d="M100 142l6 6l12-14" />
        <path className="f-orange" d="M156 150L238 98L248 112L166 164Z" />
        <path className="f-page" d="M156 150L166 164L146 168Z" />
        <path className="f-ink" d="M146 168L150 161L153 166Z" />
        <path d="M228 104L238 118" />
      </g>
    </svg>
  );
}

/** The security band's drawing: a marked document and a padlock. */
export function TrustArt() {
  return (
    <svg className="ps-band-art ps-line-art is-wide" aria-hidden="true" focusable="false" width="200" height="150" viewBox="0 0 200 150">
      <path className="f-blue" d="M18 62L120 40L136 116L34 138Z" />
      <path className="f-yellow" d="M40 78L60 74L64 92L44 96Z" />
      <path d="M76 70L112 62M80 86L116 78M48 116L100 105" />
      <rect className="f-green" x="118" y="78" width="68" height="60" rx="10" />
      <path d="M132 78V64C132 46 172 46 172 64V78" />
      <path d="M152 100v14" />
      <circle className="f-ink no-stroke" cx="152" cy="99" r="5" />
    </svg>
  );
}
