import { Suspense, type ComponentProps } from 'react';
import { Skeleton } from '@/components/ui/primitives';
import { lazyNamed } from '@/lib/later';

export { storageText } from './storageText';
export type { TrendData, TrendScope } from './HomeTrendPanels';

// The consoles can show counts and waiting work before the charts and activity feed arrive.
const panels = () => import('./HomeTrendPanels');
const TrendPanel = lazyNamed(panels, 'TrendTile');
const ActivityPanel = lazyNamed(panels, 'ActivityTile');

export function TrendTile(props: ComponentProps<typeof TrendPanel>) {
  return <Suspense fallback={<Skeleton className="h-48" />}><TrendPanel {...props} /></Suspense>;
}

export function ActivityTile(props: ComponentProps<typeof ActivityPanel>) {
  return <Suspense fallback={<Skeleton className="h-32" />}><ActivityPanel {...props} /></Suspense>;
}
