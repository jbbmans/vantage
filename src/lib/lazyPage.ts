import { createElement, lazy, useState, type ComponentType, type ReactElement } from 'react';

/** A page loaded on demand that can also be fetched ahead of the click that opens it. */
export interface LazyPage<P> {
  (props: P): ReactElement;
  /** Fetches the page's code now. Asked again, it is the same fetch; a fetch that failed is tried again. */
  preload: () => Promise<void>;
}

/**
 * A page that loads the first time it is shown, as React.lazy does, with one difference: once its code has arrived
 * (preload), the page is drawn at once and never through a placeholder.
 *
 * React keeps a placeholder on screen for 300 ms once it has shown one, so a page drawn through React.lazy waits that
 * long on its first visit even when its file is already in the browser, and only then asks the server for its data. A
 * page whose code is here is an ordinary component: it draws in the same pass as the click and its requests leave at
 * once.
 *
 * Which of the two a page is gets decided when it mounts and kept until it leaves: code that arrives while the
 * placeholder is up must not swap the page out from under the person.
 */
export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): LazyPage<P> {
  let ready: ComponentType<P> | null = null;
  let fetching: Promise<void> | null = null;
  const Later = lazy(load);
  const preload = () => {
    fetching ??= load().then((m) => { ready = m.default; }, (e: unknown) => { fetching = null; throw e; });
    return fetching;
  };
  const Page = (props: P) => {
    const [Here] = useState(() => ready);
    return Here ? createElement(Here, props) : createElement(Later as unknown as ComponentType<P>, props);
  };
  Page.preload = preload;
  return Page;
}
