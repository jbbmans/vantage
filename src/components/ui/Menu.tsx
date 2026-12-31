import React from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { notHeld } from '@/lib/keyboard';
import { cn } from '@/lib/utils';

export const Menu = DropdownMenu.Root;
export const MenuTrigger = (props: React.ComponentProps<typeof DropdownMenu.Trigger>) => <DropdownMenu.Trigger onKeyDown={notHeld} {...props} />;
export function MenuContent({ children, align = 'end', className }: { children: React.ReactNode; align?: 'start' | 'end' | 'center'; className?: string }) {
  return (
    <DropdownMenu.Portal>
      {/* The menu itself has focus while its items are still being read: a Space held then is no letter of a name to find. */}
      <DropdownMenu.Content onKeyDown={notHeld} align={align} sideOffset={6} className={cn('z-50 min-w-[220px] rounded-xl bg-surface p-1.5 shadow-pop animate-scale-in', className)}>{children}</DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
}
export function MenuItem({ children, onSelect, danger, icon: Icon, disabled }: { children: React.ReactNode; onSelect?: () => void; danger?: boolean; icon?: React.ComponentType<{ className?: string }>; disabled?: boolean }) {
  return (
    <DropdownMenu.Item disabled={disabled} onSelect={onSelect} onKeyDown={notHeld} className={cn('flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-sm outline-none transition-colors data-[highlighted]:bg-surface-2 data-[disabled]:opacity-40', danger ? 'text-bad' : 'text-ink-2 data-[highlighted]:text-ink')}>
      {Icon && <Icon className="h-4 w-4 opacity-80" />}{children}
    </DropdownMenu.Item>
  );
}
export const MenuSeparator = () => <DropdownMenu.Separator className="-mx-1.5 my-1.5 h-px bg-line" />;
