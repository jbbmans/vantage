import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowRight, Menu, Play, Plus } from 'lucide-react';
import { FAQS, OFFICIAL, SITE, contactHref, statementParagraphs } from '@/config/site';
import { publishedVideos } from '@/config/videos';
import { VERSION } from '@/lib/version';
import { TRUST_PAGES, TrustBody, TrustHero, trustPageFor, type TrustPage } from '@/pages/public/TrustPages';
import { ACCESS, ALSO, API, API_NOTES, COMPARE, FACTS, FEATURES, HOW, ROLES } from '@/pages/public/landingCopy';
import { FactIcon, FeatureArt, HeroArt, RoleArt, TrustArt } from '@/pages/public/FeatureArt';
import { Glyph, HeroScreen, PublicMark, Tag } from '@/pages/public/SampleScreens';
import { ScreensTour } from '@/pages/public/ScreensTour';
import './PublicSite.css';

/**
 * The public site (ADR-0055, in the Paper look of ADR-0063): an information page about Vantage for the analysts who would
 * use it and the people who would run it, and the plain-language trust pages beside it. White paper, warm ink, one blue
 * and two dark bands, on its own stylesheet, following the device's light or dark setting. Its screens are sample data
 * and say so. It asks nobody to sign up: access comes through a command. The command's statement and contact (OFFICIAL
 * in src/config/site.ts) appear only once they are supplied.
 */

const videos = publishedVideos();

const TRUST: Array<TrustPage['path']> = ['/security', '/privacy', '/accessibility', '/changes'];
const TRUST_LABEL: Record<TrustPage['path'], string> = { '/security': 'Security', '/privacy': 'Privacy', '/accessibility': 'Accessibility', '/changes': 'What’s new' };

// Plain links, not router links: the public page is its own document (public.html), and signing in loads the app.
// Each link into the landing page carries data-landing: where the deployment has no public page (MCEN), the server marks
// the document and the stylesheet hides them, so the plain-language pages never link to a page that is not there.
const NAV: Array<[string, string]> = [['/#screens', 'Screens'], ['/#about', 'Features'], ['/#how', 'How it works'], ['/#api', 'Integrations'], ['/#faq', 'Questions']];
const PAGE_LINKS: Array<[string, string]> = [
  ['/#about', 'What it is'], ['/#who', 'Who uses it'], ['/#screens', 'Screens'], ['/#how', 'How it works'], ['/#api', 'Integrations and API'],
  ...(videos.length ? [['/#watch', 'Videos'] as [string, string]] : []),
  ['/#access', 'Getting access'], ['/#faq', 'Questions'],
];

function SiteNav() {
  return (
    <header className="ps-nav-wrap">
      <nav className="ps-nav ps-container" aria-label="Public navigation">
        <a href="/" className="ps-brand" aria-label="Vantage home"><PublicMark size={26} /><span>Vantage</span></a>
        <div className="ps-nav-links">
          {NAV.map(([href, label]) => <a key={href} href={href} data-landing="">{label}</a>)}
          <a href="/security">Security</a>
        </div>
        <div className="ps-nav-actions">
          <a href="/login" className="ps-btn ps-btn-quiet">Sign in</a>
          <a href="/#access" className="ps-btn ps-btn-primary ps-nav-cta" data-landing="">Get access</a>
          {/* On a phone the links fold into a menu; a <details> needs no script, so it works on the prerendered page too.
              With the script, a chosen link closes it, since a link into this page loads nothing, and so does Escape. */}
          <details className="ps-nav-menu"
            onClick={(e) => { if ((e.target as Element).closest('a')) e.currentTarget.open = false; }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); } }}>
            <summary aria-label="Menu"><Menu size={20} strokeWidth={1.75} aria-hidden /></summary>
            <div className="ps-nav-sheet">
              {PAGE_LINKS.map(([href, label]) => <a key={href} href={href} data-landing="">{label}</a>)}
              <span aria-hidden data-landing="" />
              {TRUST.map((path) => <a key={path} href={path}>{TRUST_LABEL[path]}</a>)}
            </div>
          </details>
        </div>
      </nav>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="ps-footer">
      <div className="ps-container ps-footer-grid">
        <div className="ps-footer-brand">
          <span className="ps-brand"><PublicMark size={22} /><span>Vantage</span></span>
          <p>Financial management work, guided and kept on the record.</p>
          <p>Version {VERSION}</p>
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
        <div className="ps-band"><span className="ps-ruled" aria-hidden="true" /><TrustHero page={page} /></div>
        <TrustBody page={page} />
      </main>
      <SiteFooter />
    </div>
  );
}

/** A section's head: its name as the heading, then the statement it makes, then a line of context. */
function Head({ id, label, title, intro }: { id: string; label: string; title: string; intro?: string }) {
  return (
    <div className="ps-head">
      <h2 id={id} className="ps-label">{label}</h2>
      <p className="ps-title">{title}</p>
      {intro && <p className="ps-intro">{intro}</p>}
    </div>
  );
}

function Hero() {
  return (
    <div id="ps-content" className="ps-hero">
      <span className="ps-ruled is-fading" aria-hidden="true" />
      <span className="ps-dot" aria-hidden="true" style={{ top: '156.5px', left: '52%' }} />
      <span className="ps-dot" aria-hidden="true" style={{ top: '284.5px', left: '40%', animationDelay: '-6s' }} />
      <span className="ps-dot" aria-hidden="true" style={{ top: '380.5px', left: '58%', animationDelay: '-11s' }} />
      <div className="ps-container ps-hero-inner">
        <div className="ps-hero-top">
          <div className="ps-hero-copy">
            <div className="ps-kicker"><h1><PublicMark size={18} />Vantage</h1><span>For Financial Management Resource Analysts, MOS 3451</span></div>
            <p className="ps-display">Financial management work, guided from the first look to a verified close.</p>
            <p className="ps-hero-lede">Vantage takes each piece of work from the spreadsheet you already receive, through a cited procedure, to a verified outcome, and into the record your evaluation draws on. Administrators set it up once, and every 3451 in the unit works in it.</p>
            <div className="ps-actions">
              <a href="#access" className="ps-btn ps-btn-primary">How to get access</a>
              <a href="/login" className="ps-btn ps-btn-quiet">Sign in</a>
              <a href="#how" className="ps-arrow-link">See how it works<ArrowRight size={16} strokeWidth={2} aria-hidden /></a>
            </div>
          </div>
          <HeroArt />
        </div>
        <p className="ps-meta">Version {VERSION} · Desktop and phone browsers · Light and dark appearance</p>
        <HeroScreen />
      </div>
    </div>
  );
}

function Statement() {
  const statement = statementParagraphs(OFFICIAL.statement);
  if (!statement.length) return null;
  return (
    <section className="ps-section ps-container" id="statement" aria-labelledby="ps-statement-title">
      <h2 id="ps-statement-title" className="ps-label">Statement</h2>
      <div className="ps-statement">{statement.map((p) => <p key={p}>{p}</p>)}</div>
    </section>
  );
}

function Who() {
  return (
    <section className="ps-section ps-container" id="who" aria-labelledby="ps-who-title">
      <Head id="ps-who-title" label="Who uses it" title="Built for the analysts who do the work, and the people who run it." />
      <div className="ps-roles">
        {ROLES.map((role) => (
          <article key={role.label} className="ps-card ps-role">
            <RoleArt kind={role.art} />
            <h3 className={`is-${role.tone}`}>{role.label}</h3>
            <p className="ps-role-lead">{role.lead}</p>
            <p>{role.text}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function Screens() {
  return (
    <section className="ps-dark" id="screens" aria-labelledby="ps-screens-title">
      <span className="ps-grid" aria-hidden="true" />
      <span className="ps-dot is-sky" aria-hidden="true" style={{ top: '141px', left: '12%' }} />
      <span className="ps-dot is-sky" aria-hidden="true" style={{ top: '237px', left: '48%', animationDelay: '-7s' }} />
      <div className="ps-container ps-dark-inner">
        <Head id="ps-screens-title" label="Screens" title="The screens, one tab at a time." intro="Every screen below uses sample data you can click. The app has a light and a dark appearance, chosen in Settings; this tour shows the dark one." />
        <ScreensTour />
      </div>
    </section>
  );
}

function Features() {
  return (
    <section className="ps-section ps-container" id="about" aria-labelledby="ps-about-title">
      <Head id="ps-about-title" label="What Vantage is" title="The main features, each shown working." intro="A web application for Marine Corps financial management sections. Eight features carry most of the day, and the rest are listed below them." />
      <div className="ps-features">
        {FEATURES.map((feature) => (
          <article key={feature.title} className="ps-card ps-feature">
            <FeatureArt kind={feature.art} />
            <div className="ps-feature-body"><Tag tone={feature.tone}>{feature.group}</Tag><h3>{feature.title}</h3><p>{feature.text}</p></div>
          </article>
        ))}
      </div>
      <h3 className="ps-also-title">Also in Vantage</h3>
      <ul className="ps-also">{ALSO.map(([name, text]) => <li key={name}><strong>{name}</strong><span>{text}</span></li>)}</ul>
      <p className="ps-note">Vantage never writes to an official Marine Corps or DoD system. JEPES scores and fitness reports are recorded on Marine Online; Vantage keeps the working record behind them.</p>
    </section>
  );
}

function How() {
  return (
    <section className="ps-section ps-container" id="how" aria-labelledby="ps-how-title">
      <Head id="ps-how-title" label="How it works" title="From the first spreadsheet row to the evaluation it supports." intro="Vantage follows a piece of work the whole way: in from the reports you already get, through a cited procedure, to a verified outcome, and into the record your evaluations and reports draw on." />
      <ol className="ps-how">
        {HOW.map(([title, text], i) => <li key={title}><span className="ps-how-n" aria-hidden="true">{i + 1}</span><h3>{title}</h3><p>{text}</p></li>)}
      </ol>
    </section>
  );
}

function Compare() {
  return (
    <section className="ps-section ps-container" id="compare" aria-labelledby="ps-compare-title">
      <Head id="ps-compare-title" label="Compared with a spreadsheet" title="What changes, job by job." intro="Most sections run this work from workbooks today." />
      {/* A narrow screen scrolls the table, not the page, so the box can take focus and be scrolled from the keyboard. */}
      <div className="ps-table-wrap" role="region" aria-labelledby="ps-compare-title" tabIndex={0}>
        <table className="ps-cmp">
          <thead><tr><th scope="col">The job</th><th scope="col">In a spreadsheet</th><th scope="col">In Vantage</th></tr></thead>
          <tbody>
            {COMPARE.map(([job, sheet, vantage]) => (
              <tr key={job}><th scope="row">{job}</th><td className="is-quiet">{sheet}</td><td><span className="ps-cmp-yes"><Glyph name="check" size={18} weight={2.4} />{vantage}</span></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Films() {
  const film = videos.find((item) => item.id === 'trailer');
  const [activeVideo, setActiveVideo] = useState(film?.id || videos[0]?.id);
  const video = videos.find((item) => item.id === activeVideo) || videos[0];
  const player = useRef<HTMLVideoElement | null>(null);
  const chosen = useRef(false);
  const choose = (id: string) => { chosen.current = true; setActiveVideo(id); };
  useEffect(() => { if (chosen.current) player.current?.play().catch(() => undefined); }, [activeVideo]);
  if (!video) return null;
  return (
    <section className="ps-section ps-container ps-watch" id="watch" aria-labelledby="ps-watch-title">
      <div className="ps-head">
        <p className="ps-eyebrow">{video.id === 'trailer' ? 'The video' : 'Field guide'}</p>
        <h2 id="ps-watch-title" className="ps-film-title">{video.title}</h2>
        <p className="ps-intro">Recorded on the real application with demo data. Every name and number on screen is made up. The videos have music and no spoken words: what each one says is on screen, and written out under What the video says.</p>
      </div>
      <div className="mission-video-layout ps-video">
        <div className="ps-player">
          <video ref={player} key={video.id} controls playsInline preload="metadata" poster={video.poster} aria-label={video.title}>
            <source src={video.src} type="video/mp4" />
            {video.captions && <track kind="captions" src={video.captions} srcLang="en" label="English" default={video.voiced === false} />}
          </video>
        </div>
        <div className="mission-video-list" aria-label="Choose a video">
          {videos.map((item) => (
            <button type="button" key={item.id} aria-pressed={item.id === video.id} onClick={() => choose(item.id)}>
              {item.poster ? <img src={item.poster} alt="" loading="lazy" width="96" height="54" /> : <Play size={18} strokeWidth={1.75} aria-hidden />}
              <span><strong>{item.title}</strong><small>{item.length}</small></span>
            </button>
          ))}
        </div>
      </div>
      {video.transcript?.length ? (
        <details className="ps-transcript">
          <summary>What the video says</summary>
          <ol>{video.transcript.map((line, i) => <li key={i}>{line}</li>)}</ol>
        </details>
      ) : null}
    </section>
  );
}

function Trust() {
  return (
    <section className="ps-dark" id="trust" aria-labelledby="ps-trust-title">
      <span className="ps-grid is-right" aria-hidden="true" />
      <span className="ps-dot is-mint" aria-hidden="true" style={{ top: '189px', left: '56%', animationDelay: '-3s' }} />
      <span className="ps-dot is-mint" aria-hidden="true" style={{ top: '333px', left: '30%', animationDelay: '-9s' }} />
      <div className="ps-container ps-dark-inner">
        <div className="ps-dark-top">
          <Head id="ps-trust-title" label="Security, privacy and accessibility" title="Security and hosting, written for the review it will get." intro="On MCEN, Vantage runs as one container on your network, signs people in with their CAC, and sends its audit trail to your SIEM as it is written." />
          <TrustArt />
        </div>
        <ul className="ps-facts">
          {FACTS.map((fact) => <li key={fact.title}><h3><FactIcon kind={fact.icon} />{fact.title}</h3><p>{fact.text}</p></li>)}
        </ul>
        <ul className="ps-trust">
          {TRUST.map((path) => (
            <li key={path}>
              <a href={path} className="ps-trust-link"><h3>{TRUST_LABEL[path]}<ArrowRight size={16} strokeWidth={2} aria-hidden /></h3><p>{TRUST_PAGES[path].description}</p></a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Integrations() {
  return (
    <section className="ps-section ps-container" id="api" aria-labelledby="ps-api-title">
      <Head id="ps-api-title" label="Integrations and API" title="Eight connections, each set once." intro="Each is set when the service is deployed or a Unit Instance is set up. The app runs on the same JSON API you can call, described as OpenAPI 3.0." />
      <ul className="ps-api">{API.map(([name, setting, text]) => <li key={name}><strong>{name}</strong><code className="ps-mono">{setting}</code><span>{text}</span></li>)}</ul>
      <ul className="ps-api-notes">{API_NOTES.map(([name, text]) => <li key={name}><strong>{name}</strong><span>{text}</span></li>)}</ul>
    </section>
  );
}

function Faq() {
  return (
    <section className="ps-section ps-container ps-faq" id="faq" aria-labelledby="ps-faq-title">
      <Head id="ps-faq-title" label="Questions" title="What people ask first." />
      <div className="ps-faq-list">
        {FAQS.map(([q, a]) => <details key={q}><summary>{q}<Plus size={18} strokeWidth={2} aria-hidden /></summary><p>{a}</p></details>)}
      </div>
    </section>
  );
}

function Access() {
  const contact = contactHref(OFFICIAL.contact);
  return (
    <section className="ps-access" id="access" aria-labelledby="ps-access-title">
      <span className="ps-ruled" aria-hidden="true" />
      <div className="ps-container ps-access-inner">
        <Head id="ps-access-title" label="How to get access" title="Access comes through your command." intro="Accounts are not made on this page: a person joins the Unit Instance of the command they serve in." />
        <ol className="ps-steps">
          {ACCESS.map(([title, text], i) => <li key={title}><span className="ps-step-n" aria-hidden="true">{i + 1}</span><div><h3>{title}</h3><p>{text}</p></div></li>)}
        </ol>
        <div className="ps-help">
          <p><strong>Cannot sign in?</strong> Ask for help. The request goes to the people who run Vantage, needs no account, and nobody will ever ask for your password.</p>
          <div className="ps-help-links">
            <a href="/login?help" className="ps-btn ps-btn-primary">Ask for help</a>
            <a href="/login" className="ps-btn ps-btn-quiet">Sign in</a>
            {contact && OFFICIAL.contact && <a href={contact} className="ps-arrow-link">{OFFICIAL.contact.label}</a>}
          </div>
        </div>
      </div>
    </section>
  );
}

function Landing() {
  // public.html already carries the page's head; this names the tab when the app shows the page instead.
  useEffect(() => { document.title = SITE.title; }, []);
  return (
    <div className="public-site">
      <a href="#ps-content" className="ps-skip">Skip to content</a>
      <SiteNav />
      <main id="ps-main">
        <Hero />
        <Statement />
        <Who />
        <Screens />
        <Features />
        <How />
        <Compare />
        <Films />
        <Trust />
        <Integrations />
        <Faq />
        <Access />
      </main>
      <SiteFooter />
    </div>
  );
}
