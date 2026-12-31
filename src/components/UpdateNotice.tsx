import { RefreshCw } from 'lucide-react';

/** Above the page, in the app and in both consoles, once the build it was opened on is no longer the one served (useBuildWatch). */
export function UpdateNotice() {
  return (
    <div role="status" className="no-print page card mb-5 flex items-center gap-3 px-4 py-3 text-base text-ink">
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-info/10 text-info"><RefreshCw className="h-4 w-4" /></span>
      <span className="flex-1">A new version of Vantage is ready.</span>
      <button type="button" className="rounded-md bg-ink px-3.5 py-1.5 text-xs font-medium text-surface hover:brightness-125" onClick={() => { navigator.serviceWorker?.getRegistration().then((r) => r?.waiting?.postMessage('skip-waiting')); setTimeout(() => window.location.reload(), 300); }}>Reload</button>
    </div>
  );
}
