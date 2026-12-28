import type * as api from '@/lib/api';
import { formatDate } from '../../../shared/metrics';

export const errorKeys = {
  all: ['error-reports'] as const,
  overview: (unitId: string) => ['error-reports', 'overview', unitId] as const,
  series: (q: api.ErrorComparisonQuery) => ['error-reports', 'series', q] as const,
  refused: (id: string) => ['error-reports', 'refused', id] as const,
  rows: (q: object) => ['error-reports', 'rows', q] as const,
};
// Reading a unit's error reports is audited, so a page reads them when it opens, not again on every focus.
export const READ = { staleTime: 60_000, refetchOnWindowFocus: false, retry: false } as const;

export const day = (iso: string) => formatDate(iso, 'dd MMM yyyy');
/** Where focus goes when what opened a dialog is gone: the series' own heading. */
export const SERIES_HEADING = 'series-heading';
