import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.ts';

// VANTAGE-SEC-011: message HTML in an instance archive passes the email sanitizer on import, as imported mail does.

const eml = (headers: string[], body: string) => Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body}\r\n`, 'utf8');

test('an archive whose stored email HTML was altered is imported with that HTML sanitized', async () => {
  const source = await startApp();
  const fresh = await startApp();
  try {
    const op = await source.setupOperator();
    const sent = await source.call('POST', '/api/correspondence/messages/import', {
      token: op.token, raw: eml(['From: ap@vendor.com', 'To: boletz@example.mil', 'Subject: Invoice 4471', 'Message-ID: <i4471@vendor.com>'], 'Please see attached.'),
      headers: { 'content-type': 'message/rfc822', 'x-unit-id': 'G8', 'x-visibility': 'unit' },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const archive = (await source.call('GET', '/api/platform/export', { token: op.token })).body;
    const rows = archive.tables.thread_messages as Array<Record<string, unknown>>;
    assert.ok(rows.length >= 1);
    rows[0].body_html = '<p onclick="steal()">Hi</p><script>alert(1)</script><a href="javascript:alert(2)">x</a><img src="https://evil.example/t.png">';

    const freshOp = await fresh.setupOperator();
    const res = await fresh.call('POST', '/api/platform/import', { token: freshOp.token, body: archive });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const stored = (fresh.ctx.db.prepare('SELECT body_html FROM thread_messages WHERE id = ?').get(rows[0].id) as { body_html: string }).body_html;
    assert.match(stored, /<p>Hi<\/p>/);
    for (const bad of [/<script/i, /onclick/i, /javascript:/i, /evil\.example/]) assert.doesNotMatch(stored, bad);
  } finally { await source.close(); await fresh.close(); }
});
