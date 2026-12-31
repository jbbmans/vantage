import { useSyncExternalStore } from 'react';
import { COMPACT_ROW_HEIGHT, ROW_HEIGHT } from './queue';

/** What a row takes over its buttons: a pixel of its cell above and below them, and the line under the row. */
const AROUND_BUTTONS = 3;

function watch(changed: () => void) {
  const pointer = window.matchMedia('(pointer: coarse)');
  const text = new MutationObserver(changed);
  pointer.addEventListener('change', changed);
  text.observe(document.documentElement, { attributes: true, attributeFilter: ['data-text-size'] });
  return () => { pointer.removeEventListener('change', changed); text.disconnect(); };
}

/** The least height of a button in pixels: --tap (src/styles/index.css), which is nothing for a mouse. */
function tapHeight(): number {
  const root = getComputedStyle(document.documentElement);
  return (parseFloat(root.getPropertyValue('--tap')) || 0) * parseFloat(root.fontSize);
}

/**
 * The height every row has and the list counts on. Where a finger is the main pointer, a row is as tall as its buttons
 * need, compact or not: the list draws only the rows near what is in sight, and counts the rest.
 */
export function useRowHeight(compact: boolean): number {
  const tap = useSyncExternalStore(watch, tapHeight);
  return Math.max(compact ? COMPACT_ROW_HEIGHT : ROW_HEIGHT, tap && Math.ceil(tap + AROUND_BUTTONS));
}
