// Run by tests/server/requestTransaction.test.ts: a request that writes its change and then the process stops before
// the audit entry is written.
import Database from 'better-sqlite3';
import { wrap } from '../../server/lib/http.ts';

const db = new Database(process.argv[2]);
db.pragma('journal_mode = WAL');
const handler = wrap(() => {
  db.prepare("INSERT INTO changes (what) VALUES ('changed')").run();
  process.exit(9);
});
handler({ method: 'POST', ctx: { db } } as never, { getHeaders: () => ({}) } as never, () => {});
