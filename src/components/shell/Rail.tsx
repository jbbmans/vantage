import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronsLeft, ChevronsRight, X } from 'lucide-react';
import { cn, initials } from '@/lib/utils';
import Logo, { Mark } from '@/components/Logo';
import { Tooltip } from '@/components/ui/primitives';
import { roleLine } from '@/lib/view';
import { railBackground } from './helpers';
import { NavList, type NavProps } from './NavList';
import { AccountMenu, type Account } from './AccountMenu';
import { ViewSwitcher } from './ViewSwitcher';

const workspace = (wide: boolean, mobile = false) => wide ? <ViewSwitcher mobile={mobile} /> : null;

export function Rail({ nav, account, toggleRail }: { nav: NavProps; account: Account; toggleRail: () => void }) {
  const { collapsed, keysOn } = nav;
  const { identity, user, who, view, news } = account;
  return (
    <aside className={cn('no-print sticky top-0 hidden h-[100dvh] shrink-0 flex-col border-r border-white/[.07] transition-[width] duration-300 [transition-timing-function:var(--ease-spring)] lg:flex', railBackground, collapsed ? 'w-[72px]' : 'w-[248px]')}>
      <div className={cn('flex h-[60px] shrink-0 items-center border-b border-white/[.07] px-5', collapsed && 'justify-center px-0')}>
        {collapsed ? <Mark size={26} reversed /> : <Logo size={24} reversed />}
      </div>
      <div className="h-3 shrink-0" aria-hidden />
      {workspace(!collapsed)}
      <NavList mobile={false} {...nav} />
      <div className="border-t border-white/[.07] p-3">
        {!collapsed ? (
          <div className="flex items-center gap-1">
            <AccountMenu {...account} trigger={
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[4px] px-2 py-1.5 text-left transition-colors hover:bg-white/[.06]" aria-label={news.unseen ? 'Account menu. Something new in Vantage' : 'Account menu'}>
                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-white/10 text-2xs font-semibold text-white ring-1 ring-inset ring-white/10">{initials(user?.first_name, user?.last_name)}{news.unseen && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-marker ring-2 ring-frame" aria-hidden />}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-white">{who}</span>
                  <span className="block truncate text-2xs text-white/60">{roleLine(identity, view)}</span>
                </span>
              </button>
            } />
            <Tooltip content={keysOn ? 'Collapse  [' : 'Collapse'} side="right">
              <button type="button" onClick={toggleRail} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] text-white/50 transition-colors hover:bg-white/[.06] hover:text-white" aria-label="Collapse navigation"><ChevronsLeft className="h-4 w-4" /></button>
            </Tooltip>
          </div>
        ) : (
          <Tooltip content={keysOn ? 'Expand  [' : 'Expand'} side="right">
            <button type="button" onClick={toggleRail} className="flex h-9 w-full items-center justify-center rounded-[4px] text-white/50 transition-colors hover:bg-white/[.06] hover:text-white" aria-label="Expand navigation"><ChevronsRight className="h-4 w-4" /></button>
          </Tooltip>
        )}
      </div>
    </aside>
  );
}

/* The phone's menu is a dialog: focus goes in, to the page you are on, and stays in until it closes; Escape or a tap
   beside it closes it, and the page behind is out of reach meanwhile. */
export function MenuDrawer({ drawer, setDrawer, onCloseAutoFocus, onClick, nav }: {
  drawer: boolean; setDrawer: (open: boolean) => void; onCloseAutoFocus: (e: Event) => void; onClick: (e: React.MouseEvent) => void; nav: NavProps;
}) {
  return (
    <DialogPrimitive.Root open={drawer} onOpenChange={setDrawer}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="no-print fixed inset-0 z-50 bg-deep/60 backdrop-blur-sm animate-fade-in lg:hidden" />
        <DialogPrimitive.Content aria-describedby={undefined}
          className={cn('no-print fixed inset-y-0 left-0 z-50 flex w-[min(86vw,292px)] flex-col shadow-modal animate-slide-in-left focus:outline-none lg:hidden', railBackground)}
          onOpenAutoFocus={(e) => {
            const here = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('nav a[aria-current="page"]');
            if (here) { e.preventDefault(); here.focus(); }
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          onClick={onClick}>
          <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
          <aside className="flex min-h-0 flex-1 flex-col">
            <div className="mb-3 flex h-[60px] shrink-0 items-center gap-2 border-b border-white/[.07] px-5">
              <Logo size={24} reversed />
              <DialogPrimitive.Close className="ml-auto rounded-[4px] p-2 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Close menu"><X className="h-4 w-4" /></DialogPrimitive.Close>
            </div>
            {workspace(true, true)}
            <NavList mobile {...nav} />
          </aside>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
