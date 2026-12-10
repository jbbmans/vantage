import { Mark } from '@/components/Logo';

export default function AppLoader({ label = 'Loading Vantage…' }: { label?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <Mark size={48} className="animate-pulse" />
        <p className="text-sm text-ink-3">{label}</p>
      </div>
    </div>
  );
}
