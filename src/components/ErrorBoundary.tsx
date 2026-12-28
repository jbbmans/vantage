import { track } from '@/lib/telemetry';
import React from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

interface State { error: Error | null }

/**
 * Whether the browser was offline the first time each error was caught. Whether a page's code would not load because the
 * browser was offline is decided when it first fails, not when it is caught or drawn again: React.lazy throws the same
 * error on every later visit, online or not.
 */
const offlineErrors = new WeakMap<object, boolean>();

/**
 * Where an error is counted on the Usage page, from the page's address: the app passes the same mapping as its page
 * views (shared/usageSurfaces.ts); a console, whose pages are all one surface, passes that, so it does not carry the
 * app's whole map of pages.
 */
export type SurfaceOf = (pathname: string, search: string) => string;

export default class ErrorBoundary extends React.Component<{ children: React.ReactNode; resetKey?: string; full?: boolean; surface: SurfaceOf }, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error): State {
    if (error && typeof error === 'object' && !offlineErrors.has(error)) offlineErrors.set(error, typeof navigator !== 'undefined' && navigator.onLine === false);
    return { error };
  }
  // A new page clears an error the last one left; an error the new page itself throws stays, so it is caught once.
  componentDidUpdate(prev: { resetKey?: string }, prevState: State) { if (prev.resetKey !== this.props.resetKey && prevState.error && this.state.error) this.setState({ error: null }); }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Vantage page error', error, info.componentStack);
    track('reliability.client_error', { surface: this.props.surface(window.location.pathname, window.location.search), recovered: false });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.message || String(this.state.error);
    const unloaded = /dynamically imported module|Loading chunk|Importing a module script failed|error loading dynamically/i.test(message);
    // A page's code that would not load is a newer version published meanwhile, unless the browser was offline then.
    const offline = unloaded && offlineErrors.get(this.state.error) === true;
    const stale = unloaded && !offline;
    return (
      <div className={this.props.full ? 'flex min-h-screen items-center justify-center bg-canvas p-6' : 'page'}>
        <div className="card mx-auto max-w-lg p-6 text-center" role="alert">
          <div className={`mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl ring-1 ring-inset ${unloaded ? 'bg-accent/10 text-accent ring-accent/25' : 'bg-bad/10 text-bad ring-bad/30'}`}>{unloaded ? <RefreshCw className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}</div>
          <h1 className="text-xl text-ink">{offline ? 'This page could not load offline' : stale ? 'Vantage was updated' : 'This page hit an error'}</h1>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">{offline ? 'Its code was not saved on this device. Reconnect, then reload; nothing you saved is affected.' : stale ? 'A newer version was published while this tab was open. Reload to use it; nothing you saved is affected.' : 'Your records are safe; nothing was changed. Try the page again, reload, or go back to Today.'}</p>
          {!unloaded && <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-2 text-left font-mono text-2xs text-ink-3 ring-1 ring-inset ring-line">{message}</pre>}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {!unloaded && !this.props.full && <Button onClick={() => this.setState({ error: null })}>Try again</Button>}
            <Button variant={unloaded ? 'primary' : 'default'} onClick={() => window.location.reload()}><RefreshCw className="h-4 w-4" />Reload</Button>
            {!unloaded && <Button variant="primary" onClick={() => { window.location.assign('/'); }}><Home className="h-4 w-4" />Today</Button>}
          </div>
        </div>
      </div>
    );
  }
}

