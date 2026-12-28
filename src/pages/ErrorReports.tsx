import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { FileWarning, Upload } from 'lucide-react';
import { Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { PageShell } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { can, useIdentity } from '@/lib/queries';
import { subtreeOf, useView, viewLabel } from '@/lib/view';
import { usePlace } from '@/lib/place';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { PERMISSIONS } from '../../shared/permissions';
import { errorKeys, READ } from './errorReports/shared';
import { Overview } from './errorReports/Overview';
import { Series } from './errorReports/Series';
import { FileDialog } from './errorReports/FileDialog';

/**
 * Financial error reports (ADR-0021): the ULO, OCMT, UMT, invoices-on-hold and sync-error reports a unit is
 * sent, each filed as it stood on its day and kept as filed, and any two of a series compared: what is new, still
 * open, back, or resolved, what changed, and the figures that follow, each opening the rows behind it. What a person
 * may read, file or take away is the server's to decide; the page shows what it says.
 */
export default function ErrorReports() {
  const place = usePlace();
  const { data: identity } = useIdentity();
  const { view, views } = useView(identity);
  const [search, setSearch] = useSearchParams();
  const unitId = search.get('unit') || view?.id || '';
  const typeId = search.get('type') || '';
  const setQuery = (patch: Record<string, string>) => setSearch((p) => {
    const n = new URLSearchParams(p);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    return n;
  }, { replace: true });
  const [filing, setFiling] = useState<{ unitId: string; typeId: string } | null>(null);
  const overview = useQuery({ queryKey: errorKeys.overview(unitId), queryFn: () => api.errorReports(unitId), enabled: Boolean(unitId), ...READ });
  // A report is filed for this unit or one beneath it, by someone who may post its work.
  const filingUnits = useMemo(() => {
    if (!overview.data) return [];
    const ids = subtreeOf(views, overview.data.unit.id);
    return views.filter((v) => ids.includes(v.id) && v.level === 'full' && can(identity, PERMISSIONS.CREATE_SHARED_WORK, v.id));
  }, [overview.data, views, identity]);
  const openSeries = (u: string, t: string) => setQuery({ unit: u === view?.id ? '' : u, type: t, report: '', against: '' });
  const startFiling = (t = typeId) => setFiling({ unitId: filingUnits.some((u) => u.id === unitId) ? unitId : filingUnits[0]?.id ?? unitId, typeId: t });
  const canFile = Boolean(overview.data?.can.file || filingUnits.length);

  const lede = 'The error reports your units are sent, each filed as it stood on its day and kept as filed, then compared report to report: what is new, still open, back or resolved, and every figure opens the rows behind it.';
  if (!unitId) {
    return <PageShell eyebrow={place.group} title="Error reports" lede={lede}><div className="card"><EmptyState icon={FileWarning} title="No unit to show" description="Error reports are filed for a unit. Join one, or ask a leader to add you." /></div></PageShell>;
  }
  return (
    <PageShell
      eyebrow={place.group} title="Error reports" lede={lede}
      actions={canFile && overview.data ? <Button variant="primary" onClick={() => startFiling()} data-tutorial="error-reports-file"><Upload className="h-4 w-4" aria-hidden />File a report</Button> : null}
    >
      {overview.isPending ? <Skeleton className="h-64" />
        : readFailed(overview) || !overview.data ? (
          <QueryFailure error={overview.error} what="The unit’s error reports" onRetry={() => overview.refetch()}
            denied={{ title: 'Error reports are not available for this unit', description: 'They need permission to view the unit’s shared records.' }} />
        ) : typeId ? (
          <Series unitId={unitId} typeId={typeId} overview={overview.data} onBack={() => setQuery({ unit: '', type: '', report: '', against: '' })}
            onFile={() => startFiling(typeId)} search={search} setQuery={setQuery} canFile={canFile} />
        ) : (
          <Overview data={overview.data} onOpen={openSeries} onFile={canFile ? () => startFiling('') : undefined} />
        )}
      {filing && overview.data ? (
        <FileDialog
          types={overview.data.types.filter((t) => t.active)} units={filingUnits.map((u) => ({ id: u.id, label: viewLabel(u) }))}
          initial={filing} onClose={() => setFiling(null)}
          onFiled={(s) => { setFiling(null); openSeries(s.unit_id, s.type_id); }}
        />
      ) : null}
    </PageShell>
  );
}
