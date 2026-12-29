import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignWorkColumn, guessWorkColumns, headingProblem, workHeaders } from '../../shared/workColumns.ts';

test('a document identifier wins over metadata, other keys and figures regardless of column order', () => {
  const headings = ['ID', 'Account', 'Document Date', 'Document Type', 'Obligation Number', 'Fund Code', 'Undelivered Orders', 'LOA', 'SDN', 'Balance', 'Amount', 'Amount Type'];
  for (const headers of [headings, [...headings].reverse()]) {
    const mapping = guessWorkColumns(headers);
    assert.equal(mapping.SDN, 'reference');
    assert.equal(mapping.Amount, 'amount');
    assert.equal(mapping['Amount Type'], 'amount_type');
    for (const h of headings.filter((h) => !['SDN', 'Amount', 'Amount Type'].includes(h))) assert.equal(mapping[h], 'keep', h);
  }
  for (const h of ['Document #', 'Obligation Number', 'Standard Document Number (SDN)', 'DCN', 'PIID', 'Doc_No.']) {
    assert.equal(guessWorkColumns([h])[h], 'reference', h);
  }
});

test('plain spreadsheets and lifecycle amounts keep their meanings', () => {
  const fields = guessWorkColumns(['Document', 'Description', 'Due', 'Amount', 'Type', 'Status', 'Commitment Amount', 'Obligated', 'Delivered', 'Paid', 'Qty']);
  assert.deepEqual(Object.values(fields), ['reference', 'title', 'due_date', 'amount', 'amount_type', 'state', 'commitment', 'obligation', 'delivered', 'paid', 'quantity']);
  assert.equal(guessWorkColumns(['Suspense Date'])['Suspense Date'], 'due_date');
});

test('remapping a figure keeps the old source column and allows many ignored columns', () => {
  const mapping = guessWorkColumns(['Amount', 'Balance', 'Account']);
  const moved = assignWorkColumn(mapping, 'Balance', 'amount');
  assert.deepEqual(moved, { Amount: 'keep', Balance: 'amount', Account: 'keep' });
  assert.equal(mapping.Amount, 'amount');
  assert.deepEqual(assignWorkColumn(assignWorkColumn(moved, 'Amount', 'ignore'), 'Account', 'ignore'), { Amount: 'ignore', Balance: 'amount', Account: 'ignore' });
});

test('blank headings, repeated names and collisions with generated names are caught before import', () => {
  assert.deepEqual(workHeaders([' SDN ', '', 'Value']), ['SDN', 'Column 2', 'Value']);
  assert.equal(headingProblem([' SDN ', '', 'Value']), undefined);
  for (const row of [undefined, [], [' ', ''], ['SDN', ' SDN '], ['Column 2', '']]) assert.ok(headingProblem(row));
});

test('the sample UMT headers match the built-in import, with Office kept as a source column', () => {
  const sample = ['Document Number', 'Condition', 'UMT Amount', 'Due Date', 'Office'];
  assert.deepEqual(guessWorkColumns(sample), {
    'Document Number': 'reference', Condition: 'title', 'UMT Amount': 'amount', 'Due Date': 'due_date', Office: 'keep',
  });
  const mixed = guessWorkColumns([...sample, 'Amount', 'Description']);
  assert.equal(mixed.Amount, 'amount');
  assert.equal(mixed['UMT Amount'], 'keep');
  assert.equal(mixed.Description, 'title');
});

test('rows copied from the queue are read back by their own headings, and a Status column comes before a Stage one', () => {
  const copied = ['Identifier', 'What it is', 'Stage', 'Due', 'Value', 'Type'];
  assert.deepEqual(guessWorkColumns(copied), { Identifier: 'reference', 'What it is': 'title', Stage: 'state', Due: 'due_date', Value: 'amount', Type: 'amount_type' });
  const both = guessWorkColumns(['Document Number', 'Stage', 'Status']);
  assert.equal(both.Status, 'state');
  assert.equal(both.Stage, 'keep');
});
