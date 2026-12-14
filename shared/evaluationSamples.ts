/** Repeatable, non-operational examples for the isolated evaluation site. */
export const EXCEPTION_SHEET = [
  'Document Number,Description,Amount,Due Date,Status',
  'SYN-CHECK-01,Two field errors,unknown,2026-02-30,Open',
  'SYN-CHECK-02,Fractional cent,12.345,2026-12-15,Open',
  'SYN-CHECK-03,Reconcile balance,12.34,2026-12-15,Open',
  'SYN-CHECK-04,Control total,0.00,2026-12-17,Open',
  'SYN-CHECK-04,Repeated identifier,14.00,2026-12-18,Open',
].join('\n');
