/** Columns are keyed by the same trimmed header in the preview, the import, and the stored source row. */
export function workHeaders(row: string[]) {
  return Array.from(row, (cell, i) => cell?.trim() || 'Column ' + (i + 1));
}

export function headingProblem(row: string[] | undefined): string | undefined {
  if (!row?.some((cell) => cell?.trim())) return 'Choose a heading row that contains column names.';
  const seen = new Set<string>();
  for (const name of workHeaders(row)) {
    if (seen.has(name)) return '“' + name + '” appears twice. Choose the heading row or give each column a different name in the file.';
    seen.add(name);
  }
}

// Most specific matches first. Keep the other figures and identifiers available as source columns.
const fields: [string, RegExp][] = [
  ['reference', /^(sdn|standard (document|doc)( (number|no|id|num|nbr))?( sdn)?)$/],
  ['reference', /^(document|doc|reference|ref)( (number|no|id|num|nbr|identifier))?$/],
  ['reference', /^(piid|dcn|document control number|obligation (number|no|id|num|nbr)|po number|purchase order number)$/],
  ['reference', /^(id|number|no|key|identifier)$/],
  ['title', /^(description|desc|title|subject|summary|what it is|document description|transaction description|item description)$/],
  ['title', /^(condition|issue description|work description|short description)$/],
  ['due_date', /^(due|suspense|deadline|response due)( date| dt| by)?$/],
  ['amount_type', /^(amount type|value type|dollar type|type|category|kind of value)$/],
  ['amount', /^(amount|amt|value|dollars?|transaction amount|document amount|total amount)$/],
  ['amount', /^(umt|ulo|unmatched|outstanding|unliquidated|open|unpaid) (amount|amt|balance)$/],
  ['amount', /^(balance|open balance|remaining balance|outstanding balance|cost)$/],
  ['state', /^(status|state|work status|case status)$/],
  // The queue's own word, which heads the rows copied from it. A sheet with a status column as well is read by that.
  ['state', /^stage$/],
  ['quantity', /^(count|qty|quantity|how many)$/],
  ['unit_label', /^(unit label|unit of measure|uom)$/],
  ['commitment', /^(total )?(commitments?|committed|commit)( amount| amt| value)?$/],
  ['obligation', /^(total )?(obligations?|obligated|oblig)( amount| amt| value)?$/],
  ['delivered', /^(total )?(delivered|expensed?|expenses|receipt|accrual)( amount| amt| value)?$/],
  ['paid', /^(total )?(disbursements?|disbursed|paid|payment)( amount| amt| value)?$/],
  ['purchase_method', /^(method|purchase method|purchase type|vehicle|procurement method)$/],
  ['error_text', /^(error|reject|rejection|message|reason|error message|error text|reject reason|status text)$/],
];

export function guessWorkColumns(headers: string[]): Record<string, string> {
  const names = headers.map((h) => h.toLowerCase().replace(/[_.#/()-]+/g, ' ').replace(/\s+/g, ' ').trim());
  const chosen = new Map<string, string>();
  for (const [field, pattern] of fields) {
    if (chosen.has(field)) continue;
    const index = names.findIndex((name) => pattern.test(name));
    if (index >= 0) chosen.set(field, headers[index]);
  }
  const mapping = new Map(headers.map((h) => [h, 'keep']));
  for (const [field, h] of chosen) mapping.set(h, field);
  return Object.fromEntries(mapping);
}

export function assignWorkColumn(mapping: Record<string, string>, header: string, field: string) {
  const next = { ...mapping, [header]: field };
  if (field !== 'ignore' && field !== 'keep') {
    for (const h of Object.keys(next)) if (h !== header && next[h] === field) next[h] = 'keep';
  }
  return next;
}
