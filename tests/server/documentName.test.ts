import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';
import { documentName, documentNumber } from '../../shared/documentName.ts';

/** A document typed in with a title and no number is stored under a key made from its own id. Nobody reads that key as its number. */

test('a document is called by its reference, then by the key of the row it came from, and one with neither by its title', () => {
  const imported = { reference: null, natural_key: 'SYN-NAME-1', title: 'Synthetic name check' };
  assert.equal(documentNumber(imported), 'SYN-NAME-1');
  assert.equal(documentName(imported), 'SYN-NAME-1');
  assert.equal(documentNumber({ ...imported, reference: 'SYN-NAME-2' }), 'SYN-NAME-2');

  const typed = { reference: null, natural_key: 'manual:synthetic-id', title: 'Synthetic name check' };
  assert.equal(documentNumber(typed), null);
  assert.equal(documentName(typed), 'Synthetic name check');
  assert.equal(documentName({ ...typed, reference: 'SYN-NAME-3' }), 'SYN-NAME-3');
});

test('a document its sheet names by two columns is given both, with a slash between', () => {
  const twoColumns = { reference: null, natural_key: 'N0012\u001f1', title: 'Synthetic name check' };
  assert.equal(documentNumber(twoColumns), 'N0012 / 1');
  assert.equal(documentName(twoColumns), 'N0012 / 1');
});

test('search, a thread’s linked work, a drafted entry and the audit trail never give a typed document’s key as its number', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.call(method, path, { token: op.token, body });
      assert.ok(res.status < 300, `${path}: ${JSON.stringify(res.body)}`);
      return res.body;
    };
    const make = async (extra: Record<string, unknown>) => (await call('POST', '/api/work/items', { unit_id: 'G8', title: 'Synthetic name check', ...extra })).id as string;
    const [bare, numbered] = [await make({}), await make({ reference: 'SYN-NAME-4' })];

    const found = (await call('GET', '/api/search?q=synthetic%20name')).results as Array<{ id: string; title: string }>;
    assert.equal(found.find((r) => r.id === bare)?.title, 'Synthetic name check');
    assert.equal(found.find((r) => r.id === numbered)?.title, 'SYN-NAME-4 · Synthetic name check');

    const thread = await call('POST', '/api/correspondence/threads', { subject: 'Synthetic thread', unit_id: 'G8', visibility: 'unit' });
    await call('POST', `/api/correspondence/threads/${thread.id}/links`, { work_item_ids: [bare, numbered] });
    const links = (await call('GET', `/api/correspondence/threads/${thread.id}`)).links as Array<{ work_item_id: string; reference: string | null; natural_key: string; title: string }>;
    assert.equal(documentNumber(links.find((l) => l.work_item_id === numbered)!), 'SYN-NAME-4', 'a link carries the number typed for it');

    await call('POST', `/api/work/items/${bare}/entries`, { kind: 'note', text: 'Checked the synthetic award.' });
    await call('POST', `/api/work/items/${bare}/stage`, { stage: 'resolved', version: (await call('GET', `/api/work/items/${bare}`)).item.version });
    const draft = await call('POST', '/api/record/drafts/from-work', { work_item_id: bare });
    assert.equal(draft.title, 'Synthetic name check');
    assert.match(draft.wording, /^On Synthetic name check, /);
    const saved = await call('POST', `/api/record/drafts/${draft.id}/save`);
    assert.doesNotMatch(JSON.stringify([draft, saved]), /manual:/);

    // Cut to the length a draft's title may have, one ends in no space: nobody can save a title that does.
    const long = await make({ reference: 'SYN-NAME-5', title: `${'Synthetic name check '.padEnd(287, 'x')} and the rest` });
    await call('POST', `/api/work/items/${long}/entries`, { kind: 'finding', text: 'Checked the synthetic award.' });
    const cut = await call('POST', '/api/record/drafts/from-work', { work_item_id: long });
    assert.equal(cut.title, `SYN-NAME-5: ${'Synthetic name check '.padEnd(287, 'x')}`);

    await call('POST', '/api/work/items/delete', { ids: [bare, numbered] });
    const trail = app.ctx.db.prepare("SELECT entity_id, detail FROM audit_log WHERE action = 'work_deleted'").all() as Array<{ entity_id: string; detail: string | null }>;
    assert.deepEqual(new Map(trail.map((t) => [t.entity_id, t.detail])), new Map([[bare, null], [numbered, 'SYN-NAME-4']]));
  } finally { await app.close(); }
});

test('your record lists a document you worked by its number, which may be the key of its row, and one without by its title alone', async () => {
  const app = await startApp();
  try {
    const op = await app.setupOperator();
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.call(method, path, { token: op.token, body });
      assert.ok(res.status < 300, `${path}: ${JSON.stringify(res.body)}`);
      return res.body;
    };
    const ids: string[] = [];
    for (const extra of [{}, { reference: 'SYN-NAME-5' }, {}]) {
      const { id } = await call('POST', '/api/work/items', { unit_id: 'G8', title: 'Synthetic name check', ...extra });
      await call('POST', `/api/work/items/${id}/entries`, { kind: 'note', text: 'Checked the synthetic award.' });
      ids.push(id);
    }
    // As an import leaves a row whose sheet has a key column and none for the reference.
    app.ctx.db.prepare("UPDATE work_items SET natural_key = 'SYN-ROW-1' WHERE id = ?").run(ids[2]);
    const rows = (await call('GET', '/api/record/contributions')).rows as Array<{ id: string; item: { reference: string | null; title: string } }>;
    assert.deepEqual(ids.map((id) => rows.find((r) => r.id === id)?.item.reference), [null, 'SYN-NAME-5', 'SYN-ROW-1']);
  } finally { await app.close(); }
});
