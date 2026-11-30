import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowRight, ChevronRight, Menu, Play } from 'lucide-react';
import { FAQS, OFFICIAL, SITE, contactHref, statementParagraphs } from '@/config/site';
import { TRUST_PAGES, TrustBody, TrustHero, trustPageFor, type TrustPage } from '@/pages/public/TrustPages';
import { publishedVideos } from '@/config/videos';
import './PublicSite.css';

/**
 * The public site: an information page about Vantage (what it is, who uses it, how a person gets access, the films and
 * the trust pages) and the plain-language trust pages themselves. It is set in the application's dress blues on its own
 * stylesheet, and follows the device's light or dark setting. It asks nobody to sign up: access comes through a command.
 * The command's statement and contact (OFFICIAL in src/config/site.ts) appear only once they are supplied.
 */

const videos = publishedVideos();

/** What Vantage holds. Each line is something the application does today. */
const HOLDS: Array<[string, string]> = [
  ['Quick Log and the record', 'A Marine writes what they did in one sentence. Vantage reads the date, quantity, value and evaluation area, keeps the entry with its evidence, and counts it once. Entries stay private to their author until they share them with their unit.'],
  ['Work and cases', 'Taskers and the spreadsheets a section already works from become work items that someone claims and resolves, each with a history that is sealed and signed. Holding work is not credit for it.'],
  ['Readiness, training and goals', 'Readiness dates, courses, PME, qualifications, awards and goals sit beside the work, each in its own record.'],
  ['Report Studio', 'JEPES and FITREP input is drafted from the record by evaluation area, and every line cites the entry it came from, so a reviewer can open and check it.'],
  ['Counselings and messages', 'Counselings are written, shared, acknowledged and amended on the record. A leader can message the unit, with files that pass a malware scan before they go.'],
  ['Analysis', 'Leaders see who holds what, what is waiting and what is blocked, as counts with the records behind them. A count of entries is a tally of what was recorded, not a rating of anyone.'],
];

/** Who uses it, and what each sees. */
const WHO: Array<[string, string]> = [
  ['Marines, E-1 to E-4', 'Log work as it happens. The record becomes the evidence a reporting senior needs for JEPES.'],
  ['Sergeants and above', 'Draft FITREP input by evaluation area from entries you can open and check, never from memory.'],
  ['Section and command leaders', 'See who holds what, what is waiting and what is blocked, from the work itself. People are never labelled by a count.'],
  ['Financial management analysts', 'Open balances read in lifecycle order (commitment, obligation, delivered, paid), with cited procedures and the evidence each step needs.'],
  ['Unit Managers', 'Run a command’s Unit Instance: its units, people, roles, invitations and settings. Their console shows the structure, never a Marine’s records.'],
  ['Vantage Administrators', 'Keep the service-wide settings and guidance, and add or remove Unit Managers, with the Lead Unit Managers told each time. They do not read Marines’ records either.'],
];

/** How a person gets in. None of it is a sign-up. */
const ACCESS: Array<[string, string]> = [
  ['Your command sets it up', 'A command that uses Vantage has its own Unit Instance, run by its Unit Managers. Its people, units and audit trail are kept apart from every other command’s.'],
  ['Your leader brings you in', 'A leader or Unit Manager sends you an invitation link that works once, or gives your formation a join code. Where your command uses CAC sign-in, your card signs you in to the account your unit holds for you.'],
  ['You sign in', 'Use the address your command gave you, or Sign in at the top of this page.'],
];

const TRUST: Array<TrustPage['path']> = ['/security', '/privacy', '/accessibility', '/changes'];
const TRUST_LABEL: Record<TrustPage['path'], string> = { '/security': 'Security', '/privacy': 'Privacy', '/accessibility': 'Accessibility', '/changes': 'What’s new' };

// Plain links, not router links: the public page is its own document (public.html), and signing in loads the app.
// Each carries data-landing: where the deployment has no public page (MCEN), the server marks the document and the
// stylesheet hides them, so the plain-language pages never link to a page that is not there.
const PAGE_LINKS: Array<[string, string]> = [
  ['/#about', 'What it is'], ['/#who', 'Who uses it'], ['/#access', 'Getting access'],
  ...(videos.length ? [['/#watch', 'Films'] as [string, string]] : []),
  ['/#faq', 'Questions'],
];

function SiteNav() {
  return (
    <header className="ps-nav-wrap">
      <nav className="ps-nav ps-container" aria-label="Public navigation">
        <a href="/" className="ps-brand" aria-label="Vantage home"><img src="/brand/mark-reversed.svg" alt="" width="24" height="24" /><span>VANTAGE</span></a>
        <div className="ps-nav-links">
          {PAGE_LINKS.map(([href, label]) => <a key={href} href={href} data-landing="">{label}</a>)}
          <a href="/security">Security</a>
        </div>
        {/* On a phone the links fold into a menu; a <details> needs no script, so it works on the prerendered page too. */}
        <details className="ps-nav-menu">
          <summary aria-label="Menu"><Menu strokeWidth={1.75} aria-hidden /></summary>
          <div className="ps-nav-sheet">
            {PAGE_LINKS.map(([href, label]) => <a key={href} href={href} data-landing="">{label}</a>)}
            <span aria-hidden data-landing="" />
            {TRUST.map((path) => <a key={path} href={path}>{TRUST_LABEL[path]}</a>)}
          </div>
        </details>
        <a href="/login" className="ps-nav-signin">Sign in</a>
      </nav>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="ps-footer">
      <div className="ps-container ps-footer-grid">
        <div className="ps-footer-brand">
          <span className="ps-brand"><img src="/brand/mark-reversed.svg" alt="" width="22" height="22" /><span>VANTAGE</span></span>
          <p>Work, performance and readiness records for Marines and their units.</p>
        </div>
        <nav aria-label="About Vantage" data-landing="">
          <p>About Vantage</p>
          {PAGE_LINKS.map(([href, label]) => <a key={href} href={href} data-landing="">{label}</a>)}
        </nav>
        <nav aria-label="Trust">
          <p>Trust</p>
          {TRUST.map((path) => <a key={path} href={path}>{TRUST_LABEL[path]}</a>)}
          <a href="/security#report">Report a vulnerability</a>
        </nav>
        <nav aria-label="Account">
          <p>Account</p>
          <a href="/login">Sign in</a><a href="/login?help">Ask for help</a>
        </nav>
      </div>
    </footer>
  );
}

export default function PublicSite() {
  const { pathname } = useLocation();
  const trust = trustPageFor(pathname);
  return trust ? <TrustSite key={trust.path} page={trust} /> : <Landing />;
}

/** A plain-language page (security, privacy, accessibility, what’s new): the site's nav and footer around one document. */
function TrustSite({ page }: { page: TrustPage }) {
  useEffect(() => { document.title = page.title; }, [page.title]);
  return (
    <div className="public-site">
      <a href="#ps-content" className="ps-skip">Skip to content</a>
      <SiteNav />
      <main id="ps-main">
        <div className="ps-band">
          <TrustHero page={page} />
        </div>
        <TrustBody page={page} />
      </main>
      <SiteFooter />
    </div>
  );
}

/** A section's heading, its gold rule above, and an optional lede. */
function SectionHead({ id, title, lede, eyebrow }: { id: string; title: string; lede?: string; eyebrow?: string }) {
  return (
    <div className="ps-section-head">
      {eyebrow && <p className="ps-eyebrow">{eyebrow}</p>}
      <h2 id={id}>{title}</h2>
      {lede && <p className="ps-section-lede">{lede}</p>}
    </div>
  );
}

function Landing() {
  const film = videos.find((item) => item.id === 'trailer');
  const [activeVideo, setActiveVideo] = useState(film?.id || videos[0]?.id);
  const video = videos.find((item) => item.id === activeVideo) || videos[0];
  const player = useRef<HTMLVideoElement | null>(null);
  const chosen = useRef(false);
  const choose = (id: string) => { chosen.current = true; setActiveVideo(id); };
  useEffect(() => { if (chosen.current) player.current?.play().catch(() => undefined); }, [activeVideo]);
  // public.html already carries the page's head; this names the tab when the app shows the page instead.
  useEffect(() => { document.title = SITE.title; }, []);
  const statement = statementParagraphs(OFFICIAL.statement);
  const contact = contactHref(OFFICIAL.contact);

  return (
    <div className="public-site">
      <a href="#ps-content" className="ps-skip">Skip to content</a>
      <SiteNav />

      <main id="ps-main">
        <div className="ps-band">
          <div id="ps-content" className="ps-container ps-hero">
            <p className="ps-eyebrow">Marine Corps work and performance records</p>
            <h1>Vantage</h1>
            <p className="ps-lede">Where Marines log the work they do, where their leaders see who holds what, and where JEPES and FITREP input is drafted from that record, each line traced to the entry behind it.</p>
            <p className="ps-hero-links">
              <a href="#access" className="ps-button">How to get access <ArrowRight strokeWidth={1.75} aria-hidden /></a>
              <a href="/login" className="ps-text-link">Sign in</a>
            </p>
          </div>
        </div>

        {statement.length > 0 && (
          <section className="ps-section ps-container" id="statement" aria-labelledby="ps-statement-title">
            <SectionHead id="ps-statement-title" title="Statement" />
            <div className="ps-statement">{statement.map((p) => <p key={p}>{p}</p>)}</div>
          </section>
        )}

        <section className="ps-section ps-container" id="about" aria-labelledby="ps-about-title">
          <SectionHead id="ps-about-title" title="What Vantage is" lede="A web application for Marine Corps units. The same records that show a Marine their own work give a leader the section’s picture, and give Report Studio the facts for evaluation input." />
          <ul className="ps-cards">
            {HOLDS.map(([title, text]) => <li key={title} className="ps-card"><h3>{title}</h3><p>{text}</p></li>)}
          </ul>
          <p className="ps-note">Vantage never writes to an official Marine Corps or DoD system. JEPES scores and fitness reports are recorded on Marine Online; Vantage keeps the working record behind them.</p>
        </section>

        <section className="ps-section ps-container" id="who" aria-labelledby="ps-who-title">
          <SectionHead id="ps-who-title" title="Who uses it" lede="Each person sees the part of the picture their role allows." />
          <dl className="ps-roles">
            {WHO.map(([who, text]) => <div key={who}><dt>{who}</dt><dd>{text}</dd></div>)}
          </dl>
        </section>

        <section className="ps-section ps-container" id="access" aria-labelledby="ps-access-title">
          <SectionHead id="ps-access-title" title="How to get access" lede="Access comes through your command. Accounts are not made on this page: a person joins the Unit Instance of the command they serve in." />
          <ol className="ps-steps">
            {ACCESS.map(([title, text], i) => <li key={title}><span className="ps-step-n" aria-hidden>{i + 1}</span><div><h3>{title}</h3><p>{text}</p></div></li>)}
          </ol>
          <div className="ps-help">
            <p><strong>Cannot sign in?</strong> Ask for help. The request goes to the people who run Vantage, needs no account, and nobody will ever ask for your password.</p>
            <p className="ps-help-links">
              <a href="/login?help" className="ps-button">Ask for help <ArrowRight strokeWidth={1.75} aria-hidden /></a>
              {contact && OFFICIAL.contact && <a href={contact} className="ps-text-link">{OFFICIAL.contact.label}</a>}
            </p>
          </div>
        </section>

        {video && (
          <section className="ps-section ps-container ps-watch" id="watch" aria-labelledby="ps-watch-title">
            <SectionHead id="ps-watch-title" eyebrow={video.id === 'trailer' ? 'The film' : 'Field guide'} title={video.title} lede="Recorded on the real application with demo data. Every name and number on screen is made up. The films have music and no spoken words: what each one says is on screen, and written out under What the film says." />
            <div className="mission-video-layout ps-video">
              <div className="ps-player">
                <video ref={player} key={video.id} controls playsInline preload="metadata" poster={video.poster} aria-label={video.title}>
                  <source src={video.src} type="video/mp4" />
                  {video.captions && <track kind="captions" src={video.captions} srcLang="en" label="English" default={video.voiced === false} />}
                </video>
              </div>
              <div className="mission-video-list" aria-label="Choose a film">
                {videos.map((item) => (
                  <button type="button" key={item.id} aria-pressed={item.id === video.id} onClick={() => choose(item.id)}>
                    {item.poster ? <img src={item.poster} alt="" loading="lazy" width="96" height="54" /> : <Play strokeWidth={1.75} aria-hidden />}
                    <span><strong>{item.title}</strong><small>{item.length}</small></span>
                  </button>
                ))}
              </div>
            </div>
            {video.transcript?.length ? (
              <details className="ps-transcript">
                <summary>What the film says</summary>
                <ol>{video.transcript.map((line, i) => <li key={i}>{line}</li>)}</ol>
              </details>
            ) : null}
          </section>
        )}

        <section className="ps-section ps-container" id="trust" aria-labelledby="ps-trust-title">
          <SectionHead id="ps-trust-title" title="Security, privacy and accessibility" lede="How Vantage protects the records it keeps, what it keeps about a person, how it is tested for accessibility, and what changed lately." />
          <ul className="ps-trust">
            {TRUST.map((path) => (
              <li key={path}>
                <a href={path} className="ps-card ps-card-link">
                  <h3>{TRUST_LABEL[path]}<ArrowRight strokeWidth={1.75} aria-hidden /></h3>
                  <p>{TRUST_PAGES[path].description}</p>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="ps-section ps-container ps-faq" id="faq" aria-labelledby="ps-faq-title">
          <SectionHead id="ps-faq-title" title="Questions" />
          <div className="ps-faq-list">
            {FAQS.map(([q, a]) => <details key={q}><summary>{q}<ChevronRight strokeWidth={1.75} aria-hidden /></summary><p>{a}</p></details>)}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
