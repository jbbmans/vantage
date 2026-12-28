import React, { Suspense, lazy, useEffect, useReducer, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import AppShell from '@/components/AppShell';
import Dashboard from '@/pages/Dashboard';
import { ToastProvider } from '@/components/ui/toast';
import { TooltipProvider, Skeleton, EmptyState, Button } from '@/components/ui/primitives';
import { useIdentity, keys, type Identity } from '@/lib/queries';
import { hasSession, setupStatus, demoStart, errorText, type SignedOutWhy } from '@/lib/api';
import { forgetPage, pageToReturnTo, rememberPage } from '@/lib/returnTo';
import { applyAccent, applyDensity, applyTextSize, applyTheme, storedTheme } from '@/lib/theme';
import { effectiveBrand, type BrandChoices } from '../shared/branding';
import AppLoader from '@/components/AppLoader';
import { ModuleGate } from '@/components/ModuleGate';
import type { TeamSection } from '@/lib/teamAccess';
import { MOVED, movedTo } from '@/config/nav';
import { Compass, Search } from 'lucide-react';
import { LINKS, adminHref, consoleHref, siteHref } from '@/lib/links';
import { usePageTitle } from '@/lib/title';
// The pages inside the frame are declared once, where the warm-up and a hover on a link can fetch them ahead of the click.
import {
  Career, Correspondence, Duty, ErrorReports, Goals, Help, Manual, Maradmins, MemberDetail, Notifications, Profile, Readiness,
  RecordDetail, RecordHub, Records, Reference, ReportLibrary, ReportStudio, Reports, Settings, Support, Team, TeamMessage,
  Timeline, Work, WorkDetail, WorkItemPage, Workbench,
} from '@/lib/pages';

// Signed-out and one-off screens load on demand; a visitor to the public page gets public.html instead.
const Login = lazy(() => import('@/pages/Login'));
const PublicSite = lazy(() => import('@/pages/PublicSite'));
const ForcePasswordChange = lazy(() => import('@/pages/ForcePasswordChange'));
const PrintReport = lazy(() => import('@/pages/PrintReport'));
const PrintCounseling = lazy(() => import('@/pages/PrintCounseling'));
const AcceptInvitation = lazy(() => import('@/pages/AcceptInvitation'));
const DemoGovernance = lazy(() => import('@/pages/DemoGovernance'));

/** What stands in for a page whose code has not arrived. A page fetched ahead never shows it (lazyPage). */
function Fallback() {
  return <div className="page space-y-3" data-page-loading><Skeleton className="h-8 w-56" /><Skeleton className="h-40" /><Skeleton className="h-64" /></div>;
}
const D = ({ children }: { children: React.ReactNode }) => <Suspense fallback={<Fallback />}>{children}</Suspense>;
/** For whole-screen pages outside the shell, which have no skeleton of their own to show. */
const Screen = ({ children }: { children: React.ReactNode }) => <Suspense fallback={<AppLoader />}>{children}</Suspense>;

function NotFound() {
  const navigate = useNavigate();
  const search = () => window.dispatchEvent(new Event('vantage:open-palette'));
  // The shell would title this page by its address; it is no page, and says so in the tab too.
  usePageTitle('Page not found · Vantage');
  return (
    <div className="mx-auto max-w-md">
      {/* The page's own heading, so a screen reader announces where it landed; the card says what to do next. */}
      <h1 className="sr-only">Page not found</h1>
      <div className="card">
        <EmptyState icon={Compass} title="No page here" description="That address does not match anything in Vantage. It may have moved, or the link may be incomplete."
          action={<><Button variant="primary" onClick={() => navigate('/')}>Back to Today</Button><Button onClick={search}><Search className="h-4 w-4" aria-hidden />Search</Button></>} />
      </div>
    </div>
  );
}

function NavigateBridge() {
  const navigate = useNavigate();
  useEffect(() => {
    const handler = (e: Event) => navigate((e as CustomEvent<string>).detail);
    window.addEventListener('vantage:navigate', handler);
    return () => window.removeEventListener('vantage:navigate', handler);
  }, [navigate]);
  return null;
}

/** Routes that render the public page for anybody, signed in or not. Without a public site (MCEN), only the plain-language pages. */
const TRUST_ROUTES = ['/security', '/accessibility', '/privacy', '/changes'];
const PUBLIC_ROUTES = LINKS.publicSite ? ['/display', '/about', ...TRUST_ROUTES] : TRUST_ROUTES;
const isPublicRoute = (pathname: string) => PUBLIC_ROUTES.includes(pathname);

/** A page that lives on another host (the public site, the Unit Manager console): the browser goes there. */
function Elsewhere({ href, label }: { href: string; label: string }) {
  useEffect(() => { window.location.replace(href); }, [href]);
  return <AppLoader label={label} />;
}

/**
 * The Unit Manager console and the Vantage Administrator console are apps of their own. A link into either from inside the application (a
 * notification's /console/G8/access, the menu's /admin, an old /operator) leaves the application for it.
 */
function ToConsole() {
  const { pathname, search } = useLocation();
  // An old /operator?tab= link is the server's to sort between the two consoles.
  if (pathname.startsWith('/operator')) return <Elsewhere href={`/operator${search}`} label="Opening the console…" />;
  const rest = pathname.replace(/^\/console/, '') || '/';
  return <Elsewhere href={consoleHref(`${rest}${search}`)} label="Opening the Unit Manager console…" />;
}
function ToAdmin() {
  const { pathname, search } = useLocation();
  const rest = pathname.replace(/^\/admin/, '') || '/';
  return <Elsewhere href={adminHref(`${rest}${search}`)} label="Opening the Vantage Administrator console…" />;
}

/**
 * The server answers / with public.html for a signed-out visitor to a set-up instance, so the app only
 * reaches here for first-time setup or a session that turned out to have expired.
 */
function SignedOutHome({ serverError, onRetry }: { serverError: string | null; onRetry: () => void }) {
  const [state, setState] = useState<'loading' | 'setup' | 'public'>('loading');
  useEffect(() => {
    setupStatus().then((status) => setState(status.needsSetup ? 'setup' : 'public')).catch(() => setState('public'));
  }, []);
  if (state === 'loading') return <AppLoader />;
  // Where the public site has a host of its own, or there is none (MCEN), the application's front door is sign-in.
  return <Screen>{state === 'setup' || LINKS.site || !LINKS.publicSite ? <Login serverError={serverError} onRetry={onRetry} /> : <PublicSite />}</Screen>;
}

let demoStarting: { attempt: number; promise: Promise<unknown> } | null = null;

function DemoEntry() {
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    if (!demoStarting || demoStarting.attempt !== attempt) {
      const promise: Promise<unknown> = demoStart().finally(() => { if (demoStarting?.promise === promise) demoStarting = null; });
      demoStarting = { attempt, promise };
    }
    demoStarting.promise.catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [attempt]);
  if (!error) return <AppLoader label="Opening the synthetic demo" />;
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
      <div className="card w-full max-w-md"><EmptyState title="The demo could not open" description={error} action={<Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} /></div>
    </div>
  );
}

function useAccessMode(enabled: boolean) {
  const [mode, setMode] = useState<'accounts' | 'demo' | null>(null);
  useEffect(() => {
    if (!enabled) return;
    setupStatus().then((s) => setMode(s.accessMode === 'demo' ? 'demo' : 'accounts')).catch(() => setMode('accounts'));
  }, [enabled]);
  return mode;
}

function AppRoutes() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const identity = useIdentity();

  useEffect(() => {
    const onSignedIn = () => { rerender(); qc.invalidateQueries({ queryKey: keys.me }); };
    window.addEventListener('vantage:signed-in', onSignedIn);
    return () => window.removeEventListener('vantage:signed-in', onSignedIn);
  }, [qc]);

  useEffect(() => {
    applyTheme(storedTheme());
    const onSignedOut = (event: Event) => {
      // Signed out for them, a person is put back on this page when they sign in again. Having chosen to, they are not.
      if ((event as CustomEvent<SignedOutWhy>).detail === 'ended') rememberPage(qc.getQueryData<Identity>(keys.me)?.user.id, window.location.pathname);
      else forgetPage();
      qc.removeQueries({ queryKey: keys.me });
      qc.clear();
      if (!isPublicRoute(window.location.pathname)) navigate('/login', { replace: true });
      rerender();
    };
    window.addEventListener('vantage:signed-out', onSignedOut);
    return () => window.removeEventListener('vantage:signed-out', onSignedOut);
  }, [navigate, qc]);

  // Signed in again after the session was ended for them: back on the page they were on (returnTo.ts). Anyone else who
  // signs in here starts on Today, and the note is thrown away either way. It applies only where a plain sign-in leaves
  // a person: someone who signed in to accept an invitation goes on to the invitation.
  const signedInAs = identity.data?.user.id;
  useEffect(() => {
    if (!signedInAs) return;
    const to = pageToReturnTo(signedInAs);
    if (to && ['/', '/login'].includes(window.location.pathname)) navigate(to, { replace: true });
  }, [signedInAs, navigate]);

  useEffect(() => {
    const data = identity.data;
    if (!data?.prefs) return;
    if (data.prefs.theme) applyTheme(data.prefs.theme);
    // The person's own choice, else their Unit Instance's, else the service's, else Vantage's own (ADR-0078).
    const brand = effectiveBrand(data.prefs as Partial<BrandChoices>, data.unitDefaults?.brand, data.instance?.brand);
    applyAccent(brand.accent);
    applyDensity(brand.density);
    applyTextSize(brand.textSize);
  }, [identity.data]);

  const signedOut = !hasSession() || (identity.isError && (identity.error as { status?: number })?.status === 401);
  const publicStandalone = isPublicRoute(location.pathname);
  const accessMode = useAccessMode(signedOut && !publicStandalone);
  // Only a missing identity shows Sign in: one failed read of it again leaves the page as it is, with what was typed on it.
  const identityBroken = identity.isError && !identity.data && (identity.error as { status?: number })?.status !== 401;
  if (!publicStandalone && !signedOut && identity.isPending) return <AppLoader />;

  const serverError = identity.isError && (identity.error as { status?: number })?.status !== 401 ? (identity.error as Error).message : null;

  if (publicStandalone) {
    if (LINKS.site) return <Elsewhere href={siteHref(location.pathname)} label="Opening Vantage…" />;
    return <Routes><Route path="*" element={<Screen><PublicSite /></Screen>} /></Routes>;
  }

  if (identityBroken) {
    return <Routes><Route path="*" element={<Screen><Login serverError={serverError} onRetry={() => identity.refetch()} /></Screen>} /></Routes>;
  }

  if (signedOut || !identity.data) {
    if (accessMode === null) return <AppLoader />;
    if (accessMode === 'demo') return <DemoEntry />;
    return (
      <Routes>
        <Route path="/" element={<SignedOutHome serverError={serverError} onRetry={() => identity.refetch()} />} />
        <Route path="/login" element={<Screen><Login serverError={serverError} onRetry={() => identity.refetch()} /></Screen>} />
        <Route path="/register" element={<Screen><Login serverError={serverError} onRetry={() => identity.refetch()} /></Screen>} />
        <Route path="/reset" element={<Screen><Login serverError={serverError} onRetry={() => identity.refetch()} /></Screen>} />
        <Route path="/invite" element={<Screen><Login serverError={serverError} onRetry={() => identity.refetch()} /></Screen>} />
        <Route path="/setup" element={<Screen><Login serverError={serverError} onRetry={() => identity.refetch()} /></Screen>} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (identity.data.user.must_change_password) {
    return <Routes><Route path="*" element={<Screen><ForcePasswordChange /></Screen>} /></Routes>;
  }

  return (
    <Routes>
      {/* A report laid out for paper prints without the app around it (ADR-0020). */}
      <Route path="reports/print" element={<Screen><PrintReport /></Screen>} />
      {/* A counseling's worksheet laid out for paper, the same way (ADR-0027). */}
      <Route path="career/counseling/:id/print" element={<Screen><PrintCounseling /></Screen>} />
      <Route element={<AppShell />}>
        <Route index element={<Dashboard />} />
        <Route path="work" element={<Here />} />
        <Route path="work/queue" element={<D><Workbench /></D>} />
        <Route path="work/tasks" element={<D><Work section="tasks" /></D>} />
        {/* A module's page, behind its switch (ADR-0079): one that is not offered loads nothing and says so. */}
        <Route path="work/projects" element={<ModuleGate id="projects"><D><Work section="projects" /></D></ModuleGate>} />
        <Route path="work/correspondence" element={<ModuleGate id="correspondence"><D><Correspondence /></D></ModuleGate>} />
        <Route path="work/error-reports" element={<ModuleGate id="errorReports"><D><ErrorReports /></D></ModuleGate>} />
        <Route path="work/items/:id" element={<D><WorkItemPage /></D>} />
        <Route path="record" element={<Here><D><RecordHub section="overview" /></D></Here>} />
        <Route path="record/activities" element={<D><Records /></D>} />
        <Route path="record/timeline" element={<D><Timeline /></D>} />
        <Route path="record/duty" element={<ModuleGate id="duty"><D><Duty /></D></ModuleGate>} />
        <Route path="record/drafts" element={<D><RecordHub section="drafts" /></D>} />
        <Route path="record/contributions" element={<D><RecordHub section="contributions" /></D>} />
        <Route path="records/:id" element={<D><RecordDetail /></D>} />
        <Route path="records/:table/:id" element={<D><WorkDetail /></D>} />
        <Route path="goals" element={<ModuleGate id="goals"><D><Goals /></D></ModuleGate>} />
        <Route path="career" element={<Here><ModuleGate id="careerPlan"><D><Career section="plan" /></D></ModuleGate></Here>} />
        <Route path="career/training" element={<ModuleGate id="training"><D><Career section="training" /></D></ModuleGate>} />
        <Route path="career/awards" element={<ModuleGate id="awards"><D><Career section="awards" /></D></ModuleGate>} />
        <Route path="career/counseling" element={<ModuleGate id="counseling"><D><Career section="counseling" /></D></ModuleGate>} />
        <Route path="career/readiness" element={<ModuleGate id="readiness"><D><Readiness /></D></ModuleGate>} />
        <Route path="reports" element={<Here><D><ReportStudio /></D></Here>} />
        <Route path="reports/analysis" element={<D><Reports /></D>} />
        <Route path="reports/library" element={<D><ReportLibrary /></D>} />
        <Route path="reference" element={<ModuleGate id="reference"><D><Reference /></D></ModuleGate>} />
        <Route path="maradmins" element={<D><Maradmins /></D>} />
        <Route path="team" element={<Here><D><Team section="overview" /></D></Here>} />
        {TEAM_PAGES.map(([path, section]) => <Route key={path} path={`team/${path}`} element={<D><Team section={section} /></D>} />)}
        <Route path="team/messages/:id" element={<D><TeamMessage /></D>} />
        <Route path="team/:id" element={<D><MemberDetail /></D>} />
        <Route path="notifications" element={<D><Notifications /></D>} />
        <Route path="profile" element={<D><Profile /></D>} />
        <Route path="settings" element={<D><Settings /></D>} />
        <Route path="invite" element={<InvitationRoute />} />
        {/* The demo's stand-in for the Unit Manager console, and support, each exist in one mode only; the other gets a 404, not a page whose calls fail. */}
        <Route path="governance" element={identity.data.demo ? <D><DemoGovernance /></D> : <NotFound />} />
        <Route path="operator" element={<ToConsole />} />
        <Route path="console/*" element={<ToConsole />} />
        <Route path="admin/*" element={<ToAdmin />} />
        <Route path="help" element={<D><Help /></D>} />
        <Route path="help/manual" element={<D><Manual /></D>} />
        <Route path="help/manual/:chapter" element={<D><Manual /></D>} />
        <Route path="support" element={identity.data.demo ? <NotFound /> : <D><Support /></D>} />
        <Route path="support/:id" element={identity.data.demo ? <NotFound /> : <D><Support /></D>} />
        {Object.keys(MOVED).map((from) => (
          <Route key={from} path={from.slice(1)} element={<Here />} />
        ))}
        <Route path="activities/:id" element={<RedirectRecord />} />
        {['login', 'register', 'reset', 'setup'].map((path) => (
          <Route key={path} path={path} element={<Navigate to="/" replace />} />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <TooltipProvider>
      <ToastProvider>
        <BrowserRouter>
          <NavigateBridge />
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </TooltipProvider>
  );
}

/**
 * An invitation opened while signed in, or returned to after signing in to accept it (ADR-0009). Signing in rewrites the
 * address without telling the router; an invitation accepted by creating an account goes on to where that left it.
 */
function InvitationRoute() {
  if (window.location.pathname !== '/invite') return <Navigate to={`${window.location.pathname}${window.location.search}`} replace />;
  return <D><AcceptInvitation /></D>;
}

/** An address that moved (a tab that became a page, a page merged into another) goes where it lives now. */
function Here({ children }: { children?: React.ReactNode }) {
  const { pathname, search, hash } = useLocation();
  const target = movedTo(pathname, search);
  return target ? <Navigate to={`${target}${hash}`} replace /> : <>{children}</>;
}

const TEAM_PAGES: Array<[string, TeamSection]> = [['workload', 'workload'], ['roster', 'roster'], ['dashboard', 'dashboard'], ['invitations', 'invites'], ['roles', 'roles'], ['units', 'units'], ['access-log', 'audit']];

function RedirectRecord() {
  const id = window.location.pathname.split('/').pop();
  return <Navigate to={`/records/${id}`} replace />;
}
