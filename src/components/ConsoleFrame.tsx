import React, { Suspense, lazy, useEffect, useId, useReducer, useState } from 'react';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, LogOut, Moon, ShieldCheck, Sun, type LucideIcon } from 'lucide-react';
import Logo from '@/components/Logo';
import AppLoader from '@/components/AppLoader';
import ErrorBoundary from '@/components/ErrorBoundary';
import SudoDialog, { type SudoRequest } from '@/components/SudoDialog';
import IdleGuard from '@/components/IdleGuard';
import { UpdateNotice } from '@/components/UpdateNotice';
import { ToastProvider } from '@/components/ui/toast';
import { Button, EmptyState, PageHeader, Skeleton, TooltipProvider } from '@/components/ui/primitives';
import { keys, queryClient, useIdentity, useSavePrefs, type Identity } from '@/lib/queries';
import { hasSession, logout, startsAt } from '@/lib/api';
import { applyAccent, applyDensity, applyTextSize, applyTheme, resolveTheme, storedTheme } from '@/lib/theme';
import { effectiveBrand, type BrandChoices } from '../../shared/branding';
import { isCardUsername } from '../../shared/cardUsername';
import { appHref } from '@/lib/links';
import { cn } from '@/lib/utils';
import { useBuildWatch } from '@/lib/build';
import { centerInStrip, keepFocusClear } from '@/lib/keyboard';
import { usePageTitle } from '@/lib/title';

const Login = lazy(() => import('@/pages/Login'));

/**
 * The frame both consoles share: the Unit Manager console (the people who hold a Unit Instance's roles) and the
 * Vantage Administrator console (Vantage staff). Each is its own document with its own sign-in, and each admits only its audience.
 */
export interface ConsoleSection {
  path: string; label: string; icon: LucideIcon; title: string; lede: string; render: () => React.ReactElement; hidden?: boolean;
  /** The category it is listed under. The overview has none and heads the list. */
  group?: string;
}

/** Sections listed together under one category in the rail. */
export const inCategory = (group: string, sections: ConsoleSection[]): ConsoleSection[] => sections.map((s) => ({ ...s, group }));

interface SectionGroup { label: string | null; sections: ConsoleSection[] }

/** The sections in their categories, each category where its first section is; the overview, in none, comes first. */
function grouped(sections: ConsoleSection[]): SectionGroup[] {
  const groups: SectionGroup[] = [];
  for (const s of sections) {
    const label = s.group ?? null;
    const into = groups.find((g) => g.label === label);
    if (into) into.sections.push(s);
    else groups.push({ label, sections: [s] });
  }
  return groups.sort((a, b) => Number(a.label !== null) - Number(b.label !== null));
}

const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;

/** Signs out of this console only. Its session is its own; the app, on its own address, stays signed in. */
export async function signOutOfConsole() {
  try { await logout(); } catch { /* signed out either way */ }
  queryClient.clear();
  window.dispatchEvent(new CustomEvent('vantage:signed-out'));
}

export function ConsoleFrame({ basename, documentTitle, loaderLabel, variant, admits, denied, children }: {
  basename: string;
  documentTitle: string;
  loaderLabel: string;
  variant: 'console' | 'admin';
  admits: (identity: Identity) => boolean;
  denied: { title: string; description: string };
  children: (identity: Identity) => React.ReactNode;
}) {
  // Another person who signs in on this browser starts on the console's own first page, not on the application's.
  useEffect(() => startsAt(basename), [basename]);
  return (
    <TooltipProvider>
      <ToastProvider>
        <BrowserRouter basename={basename}>
          <Gate documentTitle={documentTitle} loaderLabel={loaderLabel} variant={variant} admits={admits} denied={denied}>{children}</Gate>
        </BrowserRouter>
      </ToastProvider>
    </TooltipProvider>
  );
}

/** The sign-in page's own addresses. Signing in there, or coming back to one, opens the console's first page, as in the app. */
const SIGN_IN_ADDRESS = /^\/(login|register|reset|setup)\/?$/;

function Gate({ documentTitle, loaderLabel, variant, admits, denied, children }: Omit<Parameters<typeof ConsoleFrame>[0], 'basename'>) {
  const qc = useQueryClient();
  const location = useLocation();
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const identity = useIdentity();
  const signedOut = !hasSession() || statusOf(identity.error) === 401;
  // Each section names the tab itself (ConsoleLayout); the console's own name is for sign-in, loading and a refusal.
  const showsSections = !signedOut && identity.data != null && admits(identity.data) && !identity.data.user.must_change_password;
  useEffect(() => keepFocusClear(), []);
  useEffect(() => {
    applyTheme(storedTheme());
    const signedIn = () => { rerender(); qc.invalidateQueries({ queryKey: keys.me }); };
    const signedOut = () => { qc.clear(); rerender(); };
    window.addEventListener('vantage:signed-in', signedIn);
    window.addEventListener('vantage:signed-out', signedOut);
    return () => { window.removeEventListener('vantage:signed-in', signedIn); window.removeEventListener('vantage:signed-out', signedOut); };
  }, [qc]);
  useEffect(() => { if (!showsSections) document.title = documentTitle; }, [documentTitle, showsSections]);
  useEffect(() => { if (identity.data?.prefs.theme) applyTheme(identity.data.prefs.theme); }, [identity.data?.prefs.theme]);
  useEffect(() => {
    const data = identity.data;
    if (!data?.prefs) return;
    // As in the app: the person's own choice, else their Unit Instance's, else the service's, else Vantage's own (ADR-0078).
    const brand = effectiveBrand(data.prefs as Partial<BrandChoices>, data.unitDefaults?.brand, data.instance?.brand);
    applyAccent(brand.accent);
    applyDensity(brand.density);
    applyTextSize(brand.textSize);
  }, [identity.data]);

  if (!signedOut && identity.isPending) return <AppLoader label={loaderLabel} />;
  if (signedOut || !identity.data) {
    const serverError = identity.isError && statusOf(identity.error) !== 401 ? (identity.error as Error).message : null;
    return <Suspense fallback={<AppLoader />}><Login variant={variant} serverError={serverError} onRetry={() => identity.refetch()} /></Suspense>;
  }
  const allowed = admits(identity.data);
  if (!allowed || identity.data.user.must_change_password) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-canvas p-4">
        <div className="card w-full max-w-md">
          <EmptyState icon={ShieldCheck}
            title={allowed ? 'Set your own password first' : denied.title}
            description={allowed ? 'You signed in with a temporary password. Choose your own in the app, then come back.' : denied.description}
            action={<div className="flex gap-2"><Button variant="primary" onClick={() => window.location.assign(appHref('/'))}>Open the app</Button><Button variant="ghost" onClick={() => signOutOfConsole()}>Sign out</Button></div>} />
        </div>
      </div>
    );
  }
  if (SIGN_IN_ADDRESS.test(location.pathname)) return <Navigate to="/" replace />;
  return <>{children(identity.data)}</>;
}

/**
 * `prefix` puts every section under a path of its own (the Unit Manager console's organization); `context` sits under
 * the logo (the organization switcher). `missing` words the page shown for an address no section has, where the console knows more.
 */
export function ConsoleLayout({ identity, badge, railLabel, headerLabel, eyebrow, sections, prefix = '', context, banner, missing }: {
  identity: Identity;
  badge: string;
  railLabel: string;
  headerLabel: React.ReactNode;
  eyebrow: string;
  sections: ConsoleSection[];
  prefix?: string;
  context?: React.ReactNode;
  banner?: React.ReactNode;
  missing?: { description: string; action: string };
}) {
  const location = useLocation();
  const savePrefs = useSavePrefs();
  const [theme, setTheme] = useState(() => resolveTheme(identity.prefs.theme || storedTheme()));
  const [sudo, setSudo] = useState<SudoRequest | null>(null);
  const updateReady = useBuildWatch();
  useEffect(() => {
    const ask = (e: Event) => setSudo((e as CustomEvent<SudoRequest>).detail);
    window.addEventListener('vantage:sudo-required', ask);
    return () => window.removeEventListener('vantage:sudo-required', ask);
  }, []);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    // On a phone the sections are a strip wider than the screen; keep the one you are on in view. The strip scrolls by
    // itself: scrollIntoView would also move where the first Tab starts, past the skip link.
    centerInStrip(document.querySelector('[data-strip] a[aria-current="page"]'));
    centerInStrip(document.querySelector('[data-categories] a[aria-current="true"]'));
  }, [location.pathname]);
  // "Audit trail · Unit Manager console · Vantage": each section is its own place in history and in the browser's tabs.
  const titled = (name: string) => `${name} · ${/\bVantage\b/.test(railLabel) ? railLabel : `${railLabel} · Vantage`}`;

  const shown = sections.filter((s) => !s.hidden);
  const toggleTheme = () => { const next = theme === 'dark' ? 'light' : 'dark'; setTheme(next); applyTheme(next); savePrefs.mutate({ theme: next }); };
  const who = [identity.user.rank?.abbr, identity.user.first_name, identity.user.last_name].filter(Boolean).join(' ');
  const to = (s: ConsoleSection) => `${prefix}/${s.path}`.replace(/\/$/, '') || '/';
  const groups = grouped(shown);
  const here = location.pathname.replace(/\/$/, '') || '/';
  // The category of the page you are on; on an address no section has, the overview's.
  const current: SectionGroup | undefined = groups.find((g) => g.sections.some((s) => to(s) === here)) ?? groups[0];
  const link = (s: ConsoleSection, rail: boolean) => (
    <NavLink key={s.path} to={to(s)} end className={({ isActive }) => cn(rail ? 'nav-item' : 'relative shrink-0 whitespace-nowrap pb-2.5 pt-1 text-sm font-medium text-ink-3 transition-colors hover:text-ink', !rail && isActive && 'text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ink')}>
      {rail && <s.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.6} />}
      <span className="truncate">{s.label}</span>
    </NavLink>
  );

  return (
    <div className="flex min-h-[100dvh] bg-canvas">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">Skip to content</a>
      <aside className="sticky top-0 hidden h-[100dvh] w-64 shrink-0 flex-col border-r border-line bg-rail lg:flex" aria-label={railLabel}>
        <div className="flex h-[60px] shrink-0 items-center gap-2 px-5">
          <Logo size={24} />
          <span className="whitespace-nowrap rounded-md bg-rail-active px-1.5 py-0.5 text-xs font-semibold leading-tight text-ink-2">{badge}</span>
        </div>
        {context && <div className="px-2 pb-2">{context}</div>}
        {/* Each category under its name, as a hosting control panel lists its pages; the overview, in none, heads them. */}
        <nav className="flex flex-1 flex-col overflow-y-auto px-2 pb-2 pt-2" aria-label="Sections">
          {groups.map((g) => (g.label === null
            ? <div key="" className="flex flex-col gap-px">{g.sections.map((s) => link(s, true))}</div>
            : <Category key={g.label} label={g.label}>{g.sections.map((s) => link(s, true))}</Category>))}
        </nav>
        <div className="border-t border-line p-2">
          <p className="truncate px-2.5 pt-1 text-sm font-semibold text-ink">{who}</p>
          <p className="truncate px-2.5 pb-2 text-xs text-ink-3">{isCardUsername(identity.user.username) ? identity.user.rank?.name : identity.user.username}</p>
          <a href={appHref('/')} className="nav-item"><ArrowUpRight className="h-[18px] w-[18px]" strokeWidth={1.6} /><span>Open the app</span></a>
          <button type="button" onClick={() => signOutOfConsole()} className="nav-item w-full"><LogOut className="h-[18px] w-[18px]" strokeWidth={1.6} /><span>Sign out</span></button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-[60px] items-center gap-3 border-b border-line bg-frame px-4 lg:px-8">
          <span className="flex items-center gap-2 lg:hidden"><Logo size={22} /><span className="text-xs font-semibold text-ink-3">{badge}</span></span>
          <span className="hidden min-w-0 truncate text-sm text-ink-3 lg:inline">{headerLabel}</span>
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" onClick={toggleTheme} className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label={theme === 'dark' ? 'Light theme' : 'Dark theme'}>{theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
            <a href={appHref('/')} className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink lg:hidden" aria-label="Open the app"><ArrowUpRight className="h-4 w-4" /></a>
            <button type="button" onClick={() => signOutOfConsole()} className="rounded-md p-2 text-ink-3 hover:bg-surface-2 hover:text-ink lg:hidden" aria-label="Sign out"><LogOut className="h-4 w-4" /></button>
          </div>
        </header>
        {context && <div className="border-b border-line bg-canvas px-4 py-2 lg:hidden">{context}</div>}
        {/* On a narrower screen: the categories, then the pages of the one you are in. */}
        {groups.length > 1 && (
          <nav data-categories className="flex gap-1 overflow-x-auto border-b border-line bg-canvas px-3 py-2 [scrollbar-width:none] lg:hidden" aria-label="Categories">
            {groups.map((g) => (
              <Link key={g.label ?? ''} to={to(g.sections[0])} aria-current={g === current ? 'true' : undefined}
                className={cn('shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-medium transition-colors', g === current ? 'bg-surface-2 font-semibold text-ink' : 'text-ink-3 hover:bg-surface-2 hover:text-ink')}>
                {g.label ?? g.sections[0].label}
              </Link>
            ))}
          </nav>
        )}
        {current && current.sections.length > 1 && (
          <nav data-strip className="border-b border-line bg-canvas px-2 lg:hidden" aria-label="Sections"><div className="tab-strip px-4 pt-2">{current.sections.map((s) => link(s, false))}</div></nav>
        )}
        {banner}

        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 pb-16 pt-7 outline-none sm:px-6 lg:px-10 lg:pt-10">{updateReady && <UpdateNotice />}<div className="page">
          <ErrorBoundary resetKey={location.pathname} surface={() => 'operator'}>
            <Routes>
              {shown.map((s) => (
                <Route key={s.path} path={to(s)} element={(
                  <Titled title={titled(s.title)}>
                    <PageHeader eyebrow={eyebrow} title={s.title} lede={s.lede} />
                    <Suspense fallback={<Skeleton className="h-64" />}>{s.render()}</Suspense>
                  </Titled>
                )} />
              ))}
              <Route path="*" element={(
                <Titled title={titled('No page here')}>
                  <h1 className="sr-only">No page here</h1>
                  <div className="card"><EmptyState title="No page here" description={missing?.description ?? `That address is not part of the ${railLabel.toLowerCase()}.`} action={<NavLink className="link" to={prefix || '/'}>{missing?.action ?? 'Overview'}</NavLink>} /></div>
                </Titled>
              )} />
            </Routes>
          </ErrorBoundary>
        </div></main>
      </div>
      {/* Warn before an idle session ends (10 minutes for Vantage staff, 15 for everyone else). */}
      <IdleGuard onSignOut={() => { void signOutOfConsole(); }} />
      <SudoDialog open={Boolean(sudo)} onOpenChange={(o) => { if (!o) { sudo?.cancel(); setSudo(null); } }} onConfirmed={() => { const req = sudo; setSudo(null); req?.confirm(); }} />
    </div>
  );
}

/** A category in the rail: its name, then its pages, read out as a group of that name. */
function Category({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-px pt-4">
      <p id={id} className="nav-label">{label}</p>
      {children}
    </div>
  );
}

function Titled({ title, children }: { title: string; children: React.ReactNode }) {
  usePageTitle(title);
  return <>{children}</>;
}
