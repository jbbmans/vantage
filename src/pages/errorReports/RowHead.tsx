import { cn } from '@/lib/utils';

/** A table's first cell, which names its row (WCAG 1.3.1): read with every other cell of the row. */
export const RowHead = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <th scope="row" className={cn('px-2.5 py-1.5 text-left align-top font-normal', className)}>{children}</th>
);
