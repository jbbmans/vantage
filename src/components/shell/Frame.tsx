import { CloudOff, FlaskConical, Menu as MenuIcon, Plus, RefreshCw, Search, WifiOff } from 'lucide-react';
import { cn, initials } from '@/lib/utils';
import { Kbd, Tooltip } from '@/components/ui/primitives';
import { Mark } from '@/components/Logo';
import type { Identity } from '@/lib/queries';
import { VERSION } from '@/lib/version';
import type { placeOf } from './helpers';
import { AccountMenu, type Account } from './AccountMenu';
import { NotificationBell } from './NotificationBell';

export function TopBar({ account, place, online, pending, openDrawer, setQueueOpen, setPalette, openQuickLog }: {
  account: Account; place: ReturnType<typeof placeOf>; online: boolean; pending: number; openDrawer: () => void; setQueueOpen: (open: boolean) => void;
  setPalette: (open: boolean) => void; openQuickLog: (seed?: string) => void;
}) {
  const { user, news } = account;
  return (
    // The top bar is the rail's navy, so the two read as one frame; what it holds takes the dark tokens (on-navy).
    <header className="on-navy no-print sticky top-0 z-30 flex h-[60px] items-center gap-3 border-b border-white/[.07] bg-frame px-3 sm:px-5 lg:px-8">
      <button type="button" className="rounded-[4px] p-1.5 text-ink-2 hover:bg-white/[.07] hover:text-ink lg:hidden" onClick={openDrawer} aria-label="Open menu" aria-haspopup="dialog" data-drawer-opener="menu"><MenuIcon className="h-5 w-5" /></button>
      <p className="flex min-w-0 items-baseline gap-2">
        {place.group && <><span className="hidden shrink-0 text-[15px] text-ink-3 sm:inline">{place.group}</span><span className="hidden shrink-0 text-marker/70 sm:inline" aria-hidden>/</span></>}
        <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">{place.title}</span>
        {!place.group && place.detail && <><span className="hidden shrink-0 text-marker/70 sm:inline" aria-hidden>/</span><span className="hidden truncate text-sm text-ink-3 sm:inline">{place.detail}</span></>}
      </p>
      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        {!online && <Tooltip content="Offline. New entries queue on this device."><span className="flex h-8 items-center gap-1.5 rounded-[4px] bg-warn/10 px-3 text-xs font-medium text-warn ring-1 ring-warn/25"><WifiOff className="h-3.5 w-3.5" /><span className="hidden sm:inline">Offline</span></span></Tooltip>}
        {online && pending > 0 && <button type="button" onClick={() => setQueueOpen(true)} title="Entries waiting to sync" className="flex h-8 items-center gap-1.5 rounded-[4px] bg-info/10 px-3 text-xs font-medium text-info ring-1 ring-info/25 hover:bg-info/15"><CloudOff className="h-3.5 w-3.5" />{pending} queued</button>}
        <button type="button" onClick={() => setPalette(true)} className="flex h-9 items-center gap-2 rounded-[4px] bg-white/[.05] px-3 text-sm text-ink-3 ring-1 ring-inset ring-white/[.12] transition-[box-shadow,color,background-color] hover:bg-white/[.08] hover:text-ink-2 hover:ring-white/25 md:w-64 lg:w-80" aria-label="Search" data-tutorial="search">
          <Search className="h-4 w-4 shrink-0" aria-hidden /><span className="hidden md:inline">Search work, records, reference…</span><span className="ml-auto hidden lg:inline"><Kbd>⌘K</Kbd></span>
        </button>
        {/* Below the large breakpoint the tab bar carries this, in reach of a thumb. The one global action, so the signal colour. */}
        <button type="button" onClick={() => openQuickLog('')} aria-label="Log activity" data-tutorial="log-activity"
          className="group hidden h-9 items-center gap-2 rounded-[4px] bg-signal pl-3 pr-1 lg:flex text-sm font-semibold text-signal-ink shadow-[inset_0_-1px_0_rgb(0_0_0/.25)] transition-[filter,transform] hover:brightness-[1.1] xl:pl-3.5">
          <span className="hidden xl:inline">Log activity</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-[3px] bg-black/15 transition-transform duration-200 group-hover:rotate-90"><Plus className="h-4 w-4" /></span>
        </button>
        <NotificationBell />
        <AccountMenu {...account} trigger={
          <button type="button" className="relative flex h-9 w-9 items-center justify-center rounded-[4px] bg-white/10 text-xs font-semibold text-white ring-1 ring-inset ring-white/15 transition-[filter] hover:brightness-125 lg:hidden" aria-label={news.unseen ? 'Account menu. Something new in Vantage' : 'Account menu'}>{initials(user?.first_name, user?.last_name)}{news.unseen && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-marker ring-2 ring-frame" aria-hidden />}</button>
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
      <span className="flex items-center gap-2 font-semibold"><span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-accent-soft text-accent ring-1 ring-inset ring-accent/20"><FlaskConical className="h-3.5 w-3.5" aria-hidden /></span><span className="sm:hidden">Demo</span><span className="hidden sm:inline">Synthetic demo</span></span>
      <span className="hidden text-ink-2 sm:inline">
        You are {who}, {demo.workspace?.persona === 'leader' ? 'the section lead' : 'a budget analyst'}.
        <span className="hidden md:inline"> Everything here is invented; changes last {demo.ttl_hours} hours.</span>
      </span>
      <span className="ml-auto flex items-center gap-1">
        <span className="flex rounded-[4px] bg-surface-2 p-0.5 ring-1 ring-inset ring-line">
          <button type="button" onClick={() => demo.workspace?.persona === 'leader' && switchPersona('marine')} aria-pressed={demo.workspace?.persona !== 'leader'}
            aria-label={demo.workspace?.persona === 'leader' ? 'View as the Marine' : 'The Marine'}
            className={cn('rounded-[3px] px-3 py-1 text-xs font-medium transition-colors', demo.workspace?.persona !== 'leader' ? 'bg-frame text-white' : 'text-ink-2 hover:text-ink')}>
            <span className="sm:hidden">Marine</span><span className="hidden sm:inline">{demo.workspace?.persona === 'leader' ? 'View as the Marine' : 'The Marine'}</span>
          </button>
          <button type="button" onClick={() => demo.workspace?.persona !== 'leader' && switchPersona('leader')} aria-pressed={demo.workspace?.persona === 'leader'}
            aria-label={demo.workspace?.persona === 'leader' ? 'The section lead' : 'View as the section lead'}
            className={cn('rounded-[3px] px-3 py-1 text-xs font-medium transition-colors', demo.workspace?.persona === 'leader' ? 'bg-frame text-white' : 'text-ink-2 hover:text-ink')}>
            <span className="sm:hidden">Section lead</span><span className="hidden sm:inline">{demo.workspace?.persona === 'leader' ? 'The section lead' : 'View as the section lead'}</span>
          </button>
        </span>
        <button type="button" onClick={startOver} className="ml-1 rounded-[4px] px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-surface-2 hover:text-ink sm:px-3">Start over</button>
      </span>
    </div>
  );
}

export function UpdateNotice() {
  return (
    <div role="status" className="no-print page card mb-5 flex items-center gap-3 px-4 py-3 text-base text-ink">
      <span className="flex h-7 w-7 items-center justify-center rounded-sm bg-info/10 text-info"><RefreshCw className="h-4 w-4" /></span>
      <span className="flex-1">A new version of Vantage is ready.</span>
      <button type="button" className="rounded-[4px] bg-ink px-3.5 py-1.5 text-xs font-medium text-surface hover:brightness-125" onClick={() => { navigator.serviceWorker?.getRegistration().then((r) => r?.waiting?.postMessage('skip-waiting')); setTimeout(() => window.location.reload(), 300); }}>Reload</button>
    </div>
  );
}

export function Footer({ openWhatsNew }: { openWhatsNew: () => void }) {
  return (
    <footer className="no-print mx-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pb-[calc(1.25rem+var(--tabbar,0px))] pt-4 text-xs text-ink-3 sm:mx-6 lg:mx-10">
      <button type="button" onClick={openWhatsNew} className="flex items-center gap-1.5 rounded-sm font-medium text-ink-2 transition-colors hover:text-ink" aria-label={`Vantage v${VERSION}. What’s new`} title="What’s new"><Mark size={12} />Vantage v{VERSION}</button>
      <span>Your Unit Instance’s records are kept apart from every other’s.</span>
    </footer>
  );
}
