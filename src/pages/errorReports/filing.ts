// Filing a report

export type Step = 'file' | 'sheet' | 'columns' | 'preview' | 'done';

/** The headings are chosen from the rows the upload's inspection shows, as the Import wizard's are. */
export const HEADING_ROWS = 20;

/** The column most likely to identify a row on a report filed the first time. The uploader decides. */
export const guessKey = (headers: string[]) => headers.find((h) => /\b(document|doc|reference|ref|number|no|id|key|invoice|piin|sdn)\b/i.test(h)) ?? headers[0] ?? '';

/** The step that asks for each field of a filing, and the field's name there, for a refusal that names it. */
export const FIELDS: Record<string, { step: Step; label: string }> = {
  unit_id: { step: 'file', label: 'Unit' }, type_id: { step: 'file', label: 'Report' }, as_of: { step: 'file', label: 'Stands on' },
  note: { step: 'file', label: 'Note' }, source_file_id: { step: 'file', label: 'The report' },
  sheet_name: { step: 'sheet', label: 'Sheet' }, header_row: { step: 'sheet', label: 'Heading row' },
  key_columns: { step: 'columns', label: 'Which column identifies each error' }, columns: { step: 'columns', label: 'Columns' },
};
export const STEPS: Step[] = ['file', 'sheet', 'columns', 'preview', 'done'];
export const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '');
