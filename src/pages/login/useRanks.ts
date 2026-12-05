import { useEffect, useState } from 'react';
import * as api from '@/lib/api';
import type { Rank } from '../../../shared/types';

export function useRanks() {
  const [ranks, setRanks] = useState<Array<{ id: string; abbr: string; name: string }>>([]);
  useEffect(() => {
    // GET /api/ranks (server/app.ts) sends every column of a rank but its sort order.
    api.api.get<Array<Omit<Rank, 'sort'>>>('/ranks').then((r) => setRanks(Array.isArray(r) ? r : [])).catch(() => setRanks([]));
  }, []);
  return ranks;
}
