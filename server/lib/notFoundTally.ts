import type { NextFunction, Request, Response } from 'express';

/**
 * Which addresses are answered 404, counted since the process started (17 December audit, H9: a quarter of the live
 * responses were 404 and the host keeps no request log to say why). Only the path is kept, never the query, a body or
 * who asked, and every number in a path is folded to :n so record ids do not each count apart. The tally holds at most
 * MAX_PATHS addresses; once full, new ones count under "other", so a scanner cannot grow it without end.
 */
const MAX_PATHS = 200;
const counts = new Map<string, number>();
let other = 0;
let total = 0;
const since = new Date().toISOString();

/** The address as it is counted: path only, ids and long tokens folded, at most 120 characters. */
export function countedPath(path: string): string {
  return path
    .split('?')[0]
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:n')
    .replace(/\/[A-Za-z0-9_-]{24,}(?=\/|$)/g, '/:token')
    .slice(0, 120) || '/';
}

export function countNotFound(path: string): void {
  total += 1;
  const key = countedPath(path);
  const seen = counts.get(key);
  if (seen !== undefined) counts.set(key, seen + 1);
  else if (counts.size < MAX_PATHS) counts.set(key, 1);
  else other += 1;
}

/** Counts each response that ends as 404. Mounted first, so it sees what every later handler answers. */
export function tallyNotFound(req: Request, res: Response, next: NextFunction): void {
  const path = req.originalUrl || req.url;
  res.on('finish', () => { if (res.statusCode === 404) countNotFound(path); });
  next();
}

export interface NotFoundTally { since: string; total: number; top: Array<{ path: string; count: number }>; other: number }

export function notFoundTally(limit = 5): NotFoundTally {
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([path, count]) => ({ path, count }));
  return { since, total, top, other };
}

/** For tests: start the count again. */
export function resetNotFoundTally(): void { counts.clear(); other = 0; total = 0; }
