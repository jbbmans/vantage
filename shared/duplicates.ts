const NOISE = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'for', 'with', 'in', 'on', 'at', 'by', 'from', 'via', 'per', 'totaling', 'totalling', 'across', 'over']);

export interface DupSource { id?: string; title?: string | null; date?: string | null; start_time?: string | null; dollar_amount?: number | string | null; quantity?: number | string | null; created_at?: string }

export function titleFingerprint(title = ''): string {
  return String(title).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !NOISE.has(w)).sort().join(' ');
}

export function signature(a: DupSource = {}): string {
  const date = String(a.date || '').slice(0, 10);
  const money = a.dollar_amount == null || a.dollar_amount === '' ? '' : Number(a.dollar_amount).toFixed(2);
  const qty = a.quantity == null || a.quantity === '' ? '' : String(Number(a.quantity));
  const parts = [date, money, qty, titleFingerprint(a.title || '')];
  // As an entry's fingerprint does on save (ADR-0018): a day watch and a night watch of one title on one day are two.
  if (a.start_time) parts.push(a.start_time);
  return parts.join('|');
}

export function titleSimilarity(a = '', b = ''): number {
  const setA = new Set(titleFingerprint(a).split(' ').filter(Boolean));
  const setB = new Set(titleFingerprint(b).split(' ').filter(Boolean));
  if (!setA.size || !setB.size) return 0;
  let shared = 0;
  for (const w of setA) if (setB.has(w)) shared += 1;
  return shared / (setA.size + setB.size - shared);
}

export function screenImport<T extends DupSource>(incoming: T[] = [], existing: DupSource[] = []) {
  const index = new Map<string, DupSource>();
  for (const rec of existing) index.set(signature(rec), rec);
  const fresh: T[] = [];
  const exact: T[] = [];
  const near: Array<{ row: T; match: DupSource; score: number }> = [];
  const seenThisBatch = new Set<string>();
  // Near matches only ever share a day, so each row is compared with that day's records, not all of them.
  const byDay = new Map<string, DupSource[]>();
  for (const rec of existing) { const day = String(rec.date || '').slice(0, 10); const list = byDay.get(day); if (list) list.push(rec); else byDay.set(day, [rec]); }
  for (const row of incoming) {
    const sig = signature(row);
    if (index.has(sig) || seenThisBatch.has(sig)) { exact.push(row); continue; }
    const sameDay = byDay.get(String(row.date || '').slice(0, 10)) || [];
    let best: { row: T; match: DupSource; score: number } | null = null;
    for (const candidate of sameDay) {
      const score = titleSimilarity(row.title || '', candidate.title || '');
      if (score >= 0.7 && (!best || score > best.score)) best = { row, match: candidate, score };
    }
    if (best) near.push(best);
    seenThisBatch.add(sig);
    fresh.push(row);
  }
  return { fresh, exact, near };
}

export function findDuplicates<T extends DupSource>(records: T[] = []) {
  const groups = new Map<string, T[]>();
  for (const rec of records) {
    const sig = signature(rec);
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig)!.push(rec);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      signature: signature(group[0]),
      records: [...group].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')),
      inflatedBy: (group.length - 1) * (Number(group[0].dollar_amount) || 0),
    }))
    .sort((a, b) => b.inflatedBy - a.inflatedBy || b.records.length - a.records.length);
}
