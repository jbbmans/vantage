import type { NavigateFunction } from 'react-router-dom';
import { IdCard, KeyRound, Keyboard, LifeBuoy, LogOut, Moon, RefreshCw, Settings2, ShieldCheck, Sparkles, Sun } from 'lucide-react';
import { initials } from '@/lib/utils';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/Menu';
import type { useWhatsNew } from '@/components/WhatsNewDialog';
import { signOutEverywhere, type Identity, type UnitView } from '@/lib/queries';
import { useNav } from '@/lib/useNav';
import { roleLine, viewLabel } from '@/lib/view';

export interface Account {
  identity: Identity | undefined; user: Identity['user'] | undefined; who: string; view: UnitView | null; demo: Identity['demo']; theme: 'light' | 'dark';
  news: ReturnType<typeof useWhatsNew>; navigate: NavigateFunction; toggleTheme: () => void; setShortcuts: (open: boolean) => void; openWhatsNew: () => void;
  startOver: () => void;
}

export function AccountMenu({ trigger, identity, user, who, view, demo, theme, news, navigate, toggleTheme, setShortcuts, openWhatsNew, startOver }: Account & {
  trigger: React.ReactNode;
}) {
  // The console as the menu offers it, so the two never differ on who may open it or on what it is called.
  const ownConsole = useNav().visibleNav.find((p) => p.to === '/console');
  return (
    <Menu>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent>
        <div className="mb-1 flex items-center gap-2.5 border-b border-line px-2.5 pb-2.5 pt-1.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-ink">{initials(user?.first_name, user?.last_name)}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-ink">{who}</span>
            <span className="block truncate text-xs text-ink-3">{view ? `${roleLine(identity, view)} · ${viewLabel(view)}` : 'No unit yet'}</span>
          </span>
        </div>
        <MenuItem icon={IdCard} onSelect={() => navigate('/profile')}>Your profile</MenuItem>
        <MenuItem icon={Settings2} onSelect={() => navigate('/settings')}>Settings</MenuItem>
        {ownConsole ? <MenuItem icon={ShieldCheck} onSelect={() => navigate(ownConsole.to)}>{ownConsole.label}</MenuItem> : null}
        {!demo && identity?.platform?.roles.length ? <MenuItem icon={KeyRound} onSelect={() => navigate('/admin')}>Vantage Administrator console</MenuItem> : null}
        <MenuItem onSelect={toggleTheme} icon={theme === 'dark' ? Sun : Moon}>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</MenuItem>
        <MenuItem icon={Keyboard} onSelect={() => setShortcuts(true)}>Keyboard shortcuts</MenuItem>
        <MenuItem icon={Sparkles} onSelect={openWhatsNew}>What’s new{news.unseen && <><span className="sr-only"> (new)</span><span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" aria-hidden /></>}</MenuItem>
        {!demo && <MenuItem icon={LifeBuoy} onSelect={() => navigate('/support')}>Ask for help</MenuItem>}
        <MenuSeparator />
        {demo
          ? <MenuItem icon={RefreshCw} onSelect={() => startOver()}>Start the demo over</MenuItem>
          : <MenuItem danger icon={LogOut} onSelect={() => signOutEverywhere()}>Sign out</MenuItem>}
      </MenuContent>
    </Menu>
  );
}
