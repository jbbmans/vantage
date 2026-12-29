import * as api from '@/lib/api';
import type { ImportReview } from '../../../shared/recordTransfer';

/** Either no answer came back, or the server says the import is past this step: both leave open what became of it. */
const unsettled = (e: unknown) => e instanceof api.ApiError
  && (api.isOffline(e) || (e.status >= 502 && e.status <= 504) || e.code === 'import_closed' || e.code === 'import_not_undoable');

/**
 * What became of an import whose import or undo did not report back: the import itself when it went in or was undone,
 * else null. One still waiting, let go, or that cannot be read either is null, so the first message stands and the
 * review with the person's choices stays as it is. Reading one still waiting changes nothing on the server, so the
 * review on screen is still the one the next press is checked against.
 */
export async function importOutcome(e: unknown, id: string): Promise<ImportReview | null> {
  if (!unsettled(e)) return null;
  try {
    const found = await api.recordImport(id);
    return found.status === 'imported' || found.status === 'undone' ? found : null;
  } catch { return null; }
}

export const outcomeText = (r: ImportReview) => (r.status === 'undone' ? 'Import undone.' : 'Imported.');
