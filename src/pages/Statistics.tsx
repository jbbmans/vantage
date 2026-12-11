import { PageShell } from '@/components/common';
import MarineStatisticsView from '@/components/MarineStatistics';
import { usePlace } from '@/lib/place';

/** One's own statistics (ADR-0051): every record one keeps, over a range, month by month. */
export default function Statistics() {
  const place = usePlace();
  return (
    <PageShell eyebrow={place.group} title="Statistics" lede="Your own record over a range, counted the way your reports count it.">
      <MarineStatisticsView />
    </PageShell>
  );
}
