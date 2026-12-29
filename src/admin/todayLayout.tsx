import { Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { TodayLayoutPanel, type TodayLayoutSource } from '@/components/TodayLayoutEditor';
import * as api from '@/lib/api';
import { useAdmin } from './useAdmin';
import { usePlatformCan } from './people';
import { platformHistory, usePlatformLatest } from './sections';
import { DEFAULT_TODAY_LAYOUT } from '../../shared/todayLayout';

const SETTINGS = ['todayLayout'] as const;

/**
 * The service's layout of Today (ADR-0080): for everyone who has not arranged their own and whose Unit Instance has not
 * chosen one. A setting with a history, like any other.
 */
export function TodayPage() {
  const { data, isPending, error, refetch } = useAdmin('overview', api.platformOverview);
  const latest = usePlatformLatest(SETTINGS);
  const can = usePlatformCan();
  if (isPending) return <Skeleton className="h-64" />;
  if (!data?.runtime) return <Failed error={error} retry={() => refetch()} />;
  const source: TodayLayoutSource = {
    saved: data.runtime.todayLayout ?? null,
    follow: { layout: DEFAULT_TODAY_LAYOUT, whose: 'Vantage’s' },
    save: (layout) => api.platformRuntime({ todayLayout: layout }),
    history: platformHistory({ setting: 'todayLayout' }, can),
    latest: latest.data?.latest?.todayLayout,
    editable: can('platform.settings'),
    onChanged: () => { void refetch(); void latest.refetch(); },
    subtitle: 'For everyone who has not arranged their own and whose Unit Instance has not chosen one.',
  };
  return <TodayLayoutPanel source={source} />;
}
