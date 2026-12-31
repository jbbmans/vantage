import { formatStamp } from './utils';
import { withoutCardNumber } from '../../shared/cardUsername';
import type { RecordImportOrigin } from '../../shared/api/records';

/** What a record an import brought in says after its dates, on its page and beside a report that cites it (ADR-0019). */
export const importedWords = (from: RecordImportOrigin | undefined) =>
  (from ? ` · imported ${formatStamp(from.at)}${from.filename ? ` from ${withoutCardNumber(from.filename)}` : ''}${from.author ? `, written by ${from.author}` : ''}` : '');
