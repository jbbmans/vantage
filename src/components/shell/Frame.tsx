import { CloudOff, FlaskConical, Menu as MenuIcon, Plus, RefreshCw, Search, WifiOff } from 'lucide-react';
import { cn, initials } from '@/lib/utils';
import { shortcutLabel } from '@/lib/keyboard';
import { Kbd, Tooltip } from '@/components/ui/primitives';
import { Mark } from '@/components/Logo';
import type { Identity } from '@/lib/queries';
import { VERSION } from '@/lib/version';
import type { placeOf } from './helpers';
import { AccountMenu, type Account } from './AccountMenu';
import { NotificationBell } from './NotificationBell';

/** What the top bar says with no connection: drawn as a tooltip, and read out by a screen reader. */
const OFFLINE = 'Offline. New entries queue on this device.';

export function TopBar({ account, place, online, pending, openDrawer, setQueueOpen, setPalette, openQuickLog }: {
  account: Account; place: ReturnType<typeof placeOf>; online: boolean; pending: number; openDrawer: () => void; setQueueOpen: (open: boolean) => void;
  setPalette: (open: boolean) => void; openQuickLog: (seed?: string) => void;
}) {
  const { user, news } = account;
  return (
    // The top bar stands on the page itself, edged by a hairline: where you are on the left, search and the one action on the right.
    <header className="no-print sticky top-0 z-30 flex h-[60px] items-center gap-3 border-b border-line bg-frame px-3 sm:px-5 lg:px-8">
      <button type="button" className="rounded-md p-1.5 text-ink-2 hover:bg-surface-2 hover:text-ink lg:hidden" onClick={openDrawer} aria-label="Open menu" aria-haspopup="dialog" data-drawer-opener="menu"><MenuIcon className="h-5 w-5" /></button>
      <p className="flex min-w-0 items-baseline gap-2">
        {place.group && <><span className="hidden shrink-0 text-[0.9375rem] text-ink-3 sm:inline">{place.group}</span><span className="hidden shrink-0 text-ink-3 sm:inline" aria-hidden>/</span></>}
        <span className="truncate text-[0.9375rem] font-semibold tracking-[-0.01em] text-ink">{place.title}</span>
        {!place.group && place.detail && <><span className="hidden shrink-0 text-ink-3 sm:inline" aria-hidden>/</span><span className="hidden truncate text-sm text-ink-3 sm:inline">{place.detail}</span></>}
      </p>
      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        {/* Always here and empty while online, so a screen reader hears the connection drop. It is the marker's words for a
            screen reader at every width: on a phone the marker is drawn as its icon alone, and its tooltip answers a pointer only.
            An open dialog hides the rest of the page from a screen reader, but not what carries aria-live itself. */}
        <span role="status" aria-live="polite" className="sr-only">{online ? '' : OFFLINE}</span>
        {!online && <Tooltip content={OFFLINE}><span aria-hidden className="flex h-8 items-center gap-1.5 rounded-md bg-warn/10 px-3 text-xs font-medium text-warn ring-1 ring-warn/25"><WifiOff className="h-3.5 w-3.5" /><span className="hidden sm:inline">Offline</span></span></Tooltip>}
        {online && pending > 0 && <button type="button" onClick={() => setQueueOpen(true)} title="Entries waiting to sync" className="flex h-8 items-center gap-1.5 rounded-md bg-info/10 px-3 text-xs font-medium text-info ring-1 ring-info/25 hover:bg-info/15"><CloudOff className="h-3.5 w-3.5" />{pending} queued</button>}
        {/* Named by its own words (WCAG 2.5.3, label in name), read out on a phone where they are not drawn. */}
        <button type="button" onClick={() => setPalette(true)} className="flex h-9 items-center gap-2 rounded-md bg-surface-2 px-3 text-sm text-ink-3 ring-1 ring-inset ring-line transition-[box-shadow,color,background-color] hover:bg-surface-3 hover:text-ink-2 md:w-64 lg:w-80" data-tutorial="search">
          <Search className="h-4 w-4 shrink-0" aria-hidden /><span className="sr-only md:not-sr-only">Search work, records, reference…</span><span className="ml-auto hidden lg:inline" aria-hidden><Kbd>{shortcutLabel('K')}</Kbd></span>
        </button>
        {/* Below the large breakpoint the tab bar carries this, in reach of a thumb. The one global action, so the signal colour. */}
        <button type="button" onClick={() => openQuickLog('')} aria-label="Log activity" data-tutorial="log-activity"
          className="group hidden h-9 items-center gap-1.5 rounded-md bg-signal px-2.5 text-sm font-semibold text-signal-ink shadow-[inset_0_-1px_0_rgb(0_0_0/.12)] transition-[filter] hover:brightness-110 lg:flex xl:pr-3.5">
          <Plus className="h-4 w-4 transition-transform duration-200 group-hover:rotate-90" aria-hidden />
          <span className="hidden xl:inline">Log activity</span>
        </button>
        <NotificationBell />
        <AccountMenu {...account} trigger={
          <button type="button" className="relative flex h-9 w-9 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-ink transition-[filter] hover:brightness-95 lg:hidden"><span aria-hidden>{initials(user?.first_name, user?.last_name)}</span><span className="sr-only">{news.unseen ? 'Account menu. Something new in Vantage' : 'Account menu'}</span>{news.unseen && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-frame" aria-hidden />}</button>
        } />
      </div>
    </header>
  );
}

export function DemoBar({ demo, who, switchPersona, startOver }: {
  demo: NonNullable<Identity['demo']>; who: string; switchPersona: (persona: 'marine' | 'leader') => void; startOver: () => void;
}) {
  return (
    <div role="region" aria-label="Synthetic demo" className="no-print flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2 text-sm text-ink sm:px-6 lg:px-8">
      {/* One row on a phone: what this is, whose eyes, and a way to start again. The sentence is for wider screens. */}
      <span className="flex items-center gap-2 font-semibold"><span className="flex h-6 w-6 items-center justify-center rounded-md bg-accent-soft text-accent"><FlaskConical className="h-3.5 w-3.5" aria-hidden /></span><span className="sm:hidden">Demo</span><span className="hidden sm:inline">Synthetic demo</span></span>
      <span className="hidden text-ink-2 sm:inline">
        You are {who}, {demo.workspace?.persona === 'leader' ? 'the section lead' : 'a budget analyst'}.
        <span className="hidden md:inline"> Everything here is invented; changes last {demo.ttl_hours} hours.</span>
      </span>
      <span className="ml-auto flex items-center gap-1">
        <span className="flex rounded-md bg-surface-2 p-0.5 ring-1 ring-inset ring-line">
          <button type="button" onClick={() => demo.workspace?.persona === 'leader' && switchPersona('marine')} aria-pressed={demo.workspace?.persona !== 'leader'}
            aria-label={demo.workspace?.persona === 'leader' ? 'View as the Marine' : 'The Marine'}
            className={cn('rounded-[5px] px-3 py-1 text-xs font-medium transition-colors', demo.workspace?.persona !== 'leader' ? 'bg-surface text-ink shadow-card' : 'text-ink-2 hover:text-ink')}>
            <span className="sm:hidden">Marine</span><span className="hidden sm:inline">{demo.workspace?.persona === 'leader' ? 'View as the Marine' : 'The Marine'}</span>
          </button>
          <button type="button" onClick={() => demo.workspace?.persona !== 'leader' && switchPersona('leader')} aria-pressed={demo.workspace?.persona === 'leader'}
            aria-label={demo.workspace?.persona === 'leader' ? 'The section lead' : 'View as the section lead'}
            className={cn('rounded-[5px] px-3 py-1 text-xs font-medium transition-colors', demo.workspace?.persona === 'leader' ? 'bg-surface text-ink shadow-card' : 'text-ink-2 hover:text-ink')}>
            <span className="sm:hidden">Section lead</span><span className="hidden sm:inline">{demo.workspace?.persona === 'leader' ? 'The section lead' : 'View as the section lead'}</span>
          </button>
        </span>
        <button type="button" onClick={startOver} className="ml-1 rounded-md px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-surface-2 hover:text-ink sm:px-3">Start over</button>
      </span>
    </div>
  );
}

export function UpdateNotice() {
  return (
    <div role="status" className="no-print page card mb-5 flex items-center gap-3 px-4 py-3 text-base text-ink">
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-info/10 text-info"><RefreshCw className="h-4 w-4" /></span>
      <span className="flex-1">A new version of Vantage is ready.</span>
      <button type="button" className="rounded-md bg-ink px-3.5 py-1.5 text-xs font-medium text-surface hover:brightness-125" onClick={() => { navigator.serviceWorker?.getRegistration().then((r) => r?.waiting?.postMessage('skip-waiting')); setTimeout(() => window.location.reload(), 300); }}>Reload</button>
    </div>
  );
}

export function Footer({ openWhatsNew }: { openWhatsNew: () => void }) {
  return (
    <footer className="no-print mx-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pb-[calc(1.25rem+var(--tabbar,0px))] pt-4 text-xs text-ink-3 sm:mx-6 lg:mx-10">
      <button type="button" onClick={openWhatsNew} className="flex items-center gap-1.5 rounded-sm font-medium text-ink-2 transition-colors hover:text-ink" aria-label={`Vantage v${VERSION}. What’s new`} title="What’s new"><Mark size={12} />Vantage v{VERSION}</button>
    </footer>
  );
}
