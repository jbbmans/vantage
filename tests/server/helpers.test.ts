import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import type { AppContext } from '../../server/context.ts';
import { whoActs } from '../../server/context.ts';
import { metaGet, metaSet } from '../../server/db/upgrades.ts';
import { isBoundaryRefusal } from '../../server/lib/errors.ts';
import { parseJson } from '../../server/lib/json.ts';
import { sessionCount } from '../../server/auth/sessions.ts';
import { worstStatus } from '../../server/services/operations.ts';
import { dutyCode } from '../../server/services/unitConfig.ts';
import { capitalize, escapeRe, plural, pluralFormatted } from '../../shared/metrics.ts';
import { midSentence } from '../../shared/procedures.ts';
import { entered } from '../../shared/jepesEstimate.ts';
import { finiteNumber } from '../../shared/metricEngine.ts';
import { optionalText, requiredText } from '../../shared/schemas.ts';
import { inAppLink } from '../../shared/notifications.ts';
import { bucketFigure, type Bucket, type Visual } from '../../shared/unitAnalytics.ts';
import { errorTypeCode } from '../../shared/errorReports.ts';

// Helpers that several modules once each wrote for themselves. Each now has one home; these pin what it says.

test('a count reads with its noun: the raw number for messages, the formatted one for pages', () => {
  assert.equal(plural(1, 'file'), '1 file');
  assert.equal(plural(2, 'file'), '2 files');
  assert.equal(plural(0, 'expired session'), '0 expired sessions');
  assert.equal(plural(1234, 'row'), '1234 rows', 'no thousands separator, as server messages have always read');
  assert.equal(plural(3, 'entry', 'entries'), '3 entries');
  assert.equal(pluralFormatted(1, 'course'), '1 course');
  assert.equal(pluralFormatted(2, 'course'), '2 courses');
  assert.equal(pluralFormatted(1234, 'row'), '1,234 rows');
  assert.equal(pluralFormatted(1000, 'CEU'), '1,000 CEUs');
  assert.equal(pluralFormatted(1.5, 'hour'), '1.5 hours');
});

test('text helpers: a capital first letter, a literal RegExp, and a title as it reads mid-sentence', () => {
  assert.equal(capitalize(''), '');
  assert.equal(capitalize('each entry’s title'), 'Each entry’s title');
  assert.equal(capitalize('OCMT'), 'OCMT');
  const metas = '.*+?^${}()|[]\\';
  assert.equal(escapeRe(metas), '\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\');
  assert.ok(new RegExp(`^${escapeRe(metas)}$`).test(metas));
  assert.ok(new RegExp(`^${escapeRe('GCSS-MC (DAI)')}$`).test('GCSS-MC (DAI)'));
  assert.equal(midSentence('Verify the obligation'), 'verify the obligation');
  assert.equal(midSentence('On SYN-LC-1'), 'on SYN-LC-1');
  assert.equal(midSentence('Marines'), 'marines');
  assert.equal(midSentence('OCMT research'), 'OCMT research', 'an acronym keeps its case');
  assert.equal(midSentence('a lower start'), 'a lower start');
  assert.equal(midSentence(''), '');
});

test('figures typed into a form: entered or not, and a finite number or null', () => {
  assert.equal(entered(null), false);
  assert.equal(entered(undefined), false);
  assert.equal(entered('   '), false);
  assert.equal(entered(0), true);
  assert.equal(entered('0'), true);
  assert.equal(finiteNumber('12.5'), 12.5);
  assert.equal(finiteNumber(0), 0);
  assert.equal(finiteNumber(''), null);
  assert.equal(finiteNumber(null), null);
  assert.equal(finiteNumber('x'), null);
  assert.equal(finiteNumber('Infinity'), null);
  assert.equal(finiteNumber(' 7 '), 7);
});

test('case text is trimmed and held to its limit; a blank optional one is null', () => {
  assert.equal(requiredText(5).parse('  ab '), 'ab');
  const blank = requiredText(5).safeParse('   ');
  assert.equal(blank.success, false);
  assert.equal(blank.error?.issues[0].message, 'Required.');
  assert.equal(requiredText(5, 'Say what was found.').safeParse('').error?.issues[0].message, 'Say what was found.');
  assert.equal(requiredText(5).safeParse('abcdef').error?.issues[0].message, 'Keep it under 5 characters.');
  assert.equal(optionalText(5).parse(' x '), 'x');
  assert.equal(optionalText(5).parse(''), null);
  assert.equal(optionalText(5).parse(null), null);
  assert.equal(optionalText(5).parse(undefined), null);
  assert.equal(optionalText(5).safeParse('abcdef').success, false);
});

test('a notice link is one the router can follow, or none', () => {
  assert.equal(inAppLink('/work/items/1'), '/work/items/1');
  assert.equal(inAppLink('//elsewhere.example/x'), null);
  assert.equal(inAppLink('https://elsewhere.example/x'), null);
  assert.equal(inAppLink(''), null);
  assert.equal(inAppLink(null), null);
});

test('a chart bucket reads in its own format, or the visual’s', () => {
  const visual = { format: 'hours' } as unknown as Visual;
  const bucket = { key: 'a', label: 'A', value: 1234.5, values: [2, 3] } as unknown as Bucket;
  assert.equal(bucketFigure(visual, bucket), '1,234.5 h');
  assert.equal(bucketFigure(visual, bucket, 1), '3 h');
  assert.equal(bucketFigure(visual, { ...bucket, format: 'days', value: 1 }), '1 day');
  assert.equal(bucketFigure({ format: 'number' } as unknown as Visual, { ...bucket, value: 1000 }), '1,000');
});

test('a person is named by first and last name, or by username when both are blank', () => {
  assert.equal(whoActs({ first_name: 'Ann', last_name: 'Lee', username: 'alee' }), 'Ann Lee');
  assert.equal(whoActs({ first_name: '', last_name: 'Lee', username: 'alee' }), 'Lee');
  assert.equal(whoActs({ first_name: '', last_name: '', username: 'alee' }), 'alee');
});

test('server helpers: the meta table, a boundary refusal, JSON in a column, the worst check and a code', () => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE sessions (id TEXT PRIMARY KEY)');
    assert.equal(metaGet(db, 'schema_version'), null);
    metaSet(db, 'schema_version', '40');
    metaSet(db, 'schema_version', '41');
    assert.equal(metaGet(db, 'schema_version'), '41', 'a second write replaces the first');
    const ctx = { db } as unknown as AppContext;
    assert.equal(sessionCount(ctx), 0);
    db.exec("INSERT INTO sessions (id) VALUES ('a'), ('b')");
    assert.equal(sessionCount(ctx), 2);
  } finally { db.close(); }

  const refusal = (message: string, code = 'SQLITE_CONSTRAINT_TRIGGER') => Object.assign(new Error(message), { code });
  assert.equal(isBoundaryRefusal(refusal('cross_instance: unit_members')), true);
  assert.equal(isBoundaryRefusal(refusal('timeframe: ends before it starts')), false);
  assert.equal(isBoundaryRefusal(refusal('cross_instance: unit_members', 'SQLITE_CONSTRAINT')), false);
  assert.equal(isBoundaryRefusal('cross_instance:'), false);

  assert.deepEqual(parseJson('{"a":1}', {}), { a: 1 });
  assert.equal(parseJson('null', 1), null);
  assert.equal(parseJson('', 7), 7);
  assert.equal(parseJson(null, 7), 7);
  assert.equal(parseJson(undefined, 7), 7);
  assert.equal(parseJson('{not json', 7), 7);

  assert.equal(worstStatus([]), 'ok');
  assert.equal(worstStatus(['ok', 'info']), 'ok', 'a note never lowers the status');
  assert.equal(worstStatus(['ok', 'warn', 'info']), 'warn');
  assert.equal(worstStatus(['warn', 'fail', 'ok']), 'fail');

  assert.equal(dutyCode(' staff duty  nco! '), 'STAFF-DUTY-NCO');
  assert.equal(dutyCode('-a very long duty name past twenty-'), 'A-VERY-LONG-DUTY-NAM');
  assert.equal(dutyCode, errorTypeCode, 'a duty code is made as a report type code is');
});
