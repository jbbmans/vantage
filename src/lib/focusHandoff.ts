import { useEffect, useRef, type RefObject } from 'react';
import { onePress } from './keyboard';

const rowsIn = (root: RefObject<HTMLElement | null>) => [...(root.current?.querySelectorAll('li') ?? [])];
const rowOf = (root: RefObject<HTMLElement | null>, control: Element) => rowsIn(root).findIndex((row) => row.contains(control));

/**
 * A control can go away with what it did: a claimed row leaves its list, and Release leaves a document nobody holds. The
 * focus on it then falls to the page, and Tab starts again from the top (WCAG 2.4.3). When the control was in `root`, focus
 * goes to what `next` names, which without one is the link of the row now in its place, or else to the start of the page's
 * content. Only while nothing else has been focused or pressed since, so a refresh never pulls anyone back. The key that
 * did it may still be held: what it lands on is not pressed by its repeats.
 */
export function useFocusHandoff(root: RefObject<HTMLElement | null>, next?: () => HTMLElement | null | undefined) {
  const held = useRef<{ control: Element; row: number } | null>(null);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const control = event.target as Element;
      held.current = root.current?.contains(control) ? { control, row: rowOf(root, control) } : null;
    };
    const onPress = (event: Event) => { if (!held.current?.control.contains(event.target as Node)) held.current = null; };
    const onKey = (event: KeyboardEvent) => { if (root.current?.contains(event.target as Node)) onePress(event); };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('focusin', onFocus); document.removeEventListener('pointerdown', onPress); document.removeEventListener('keydown', onKey); };
  }, [root]);
  // After every draw of the owner: where the control stands while it is there, and where focus goes once it is not.
  useEffect(() => {
    const at = held.current;
    if (!at) return;
    if (at.control.isConnected) { at.row = rowOf(root, at.control); return; }
    held.current = null;
    if (document.activeElement !== document.body) return;
    const left = rowsIn(root);
    const to = next ? next() : left[Math.min(Math.max(at.row, 0), left.length - 1)]?.querySelector<HTMLElement>('a[href]');
    (to ?? document.getElementById('main'))?.focus({ preventScroll: true });
  });
}
