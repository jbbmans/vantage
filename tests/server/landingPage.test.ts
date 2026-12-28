import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../../server/config.ts';
import { FAQS, OFFICIAL, contactHref, statementParagraphs } from '../../src/config/site.ts';
import { ALSO, COMPARE, FEATURES, HOW, ROLES } from '../../src/pages/public/landingCopy.ts';

// The public landing page (ADR-0055): an official information page, not a product page. These read the page as it is
// prerendered, the way a crawler or a reader with scripts off gets it.
const SAAS = /vantageusmc|sign[- ]?up|pricing|price|subscri|free trial|self[- ]host|your own network|per seat|buy now|\bwww\.|https?:|\.com\b/i;
const APPROVAL = /\b(approved|accredit\w*|authori[sz]ed to operate|authority to operate|ATO|endorsed|certified)\b/i;
const PLACEHOLDER = /\b(TBD|TODO|lorem|placeholder|XXX)\b|\[[^\]]*(name|contact|statement|email)[^\]]*\]/i;
const BUILT = join(PROJECT_ROOT, 'dist/public.html');
const needsBuild = { skip: !existsSync(BUILT) && 'needs npm run build' };

function landing() {
  const html = readFileSync(BUILT, 'utf8');
  const body = html.slice(html.indexOf('<body'));
  const text = body.replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
  return { html, body, text };
}

test('the landing page says what Vantage is, who uses it, how to get access, and links the trust pages', needsBuild, () => {
  const { body, text } = landing();
  for (const id of ['about', 'who', 'access', 'trust', 'faq']) assert.match(body, new RegExp(`id="${id}"`), `section #${id}`);
  for (const heading of ['What Vantage is', 'Who uses it', 'How to get access', 'Security, privacy and accessibility', 'Questions']) {
    assert.ok(text.includes(heading), heading);
  }
  assert.ok(text.includes('Access comes through your command.'));
  for (const path of ['/security', '/privacy', '/accessibility', '/changes']) assert.match(body, new RegExp(`href="${path}"`), path);
  assert.match(body, /href="\/login"/, 'a way to sign in');
  assert.match(body, /href="\/login\?help"/, 'a way to ask for help that needs no account');
  assert.equal((body.match(/<h1[\s>]/g) || []).length, 1, 'one h1');
});

test('the landing page carries no sales or sign-up wording and claims no approval', needsBuild, () => {
  const { text } = landing();
  const sales = text.match(SAAS);
  assert.equal(sales, null, `sales wording near: ${sales ? text.slice(Math.max(0, sales.index! - 60), sales.index! + 40) : ''}`);
  const approval = text.match(APPROVAL);
  assert.equal(approval, null, `an approval claim near: ${approval ? text.slice(Math.max(0, approval.index! - 60), approval.index! + 40) : ''}`);
  for (const [q, a] of FAQS) {
    assert.doesNotMatch(`${q} ${a}`, SAAS, q);
    assert.doesNotMatch(`${q} ${a}`, APPROVAL, q);
  }
});

test('the statement and the contact are shown only once their words are supplied, and nothing stands in for them', needsBuild, () => {
  const { body, text } = landing();
  assert.doesNotMatch(text, PLACEHOLDER);
  if (!statementParagraphs(OFFICIAL.statement).length) assert.doesNotMatch(body, /id="statement"/, 'no empty statement section');
  if (!contactHref(OFFICIAL.contact)) assert.doesNotMatch(body, /href="mailto:/, 'no contact address nobody supplied');
});

test('a supplied statement keeps its paragraphs, and only a mail or https contact is linked', () => {
  assert.deepEqual(statementParagraphs(null), []);
  assert.deepEqual(statementParagraphs('  \n\n '), []);
  assert.deepEqual(statementParagraphs('First line\nwrapped.\n\n  Second   paragraph. '), ['First line wrapped.', 'Second paragraph.']);
  assert.equal(contactHref(null), null);
  assert.equal(contactHref({ label: ' ', href: 'mailto:help@example.mil' }), null, 'a contact with no label is not shown');
  assert.equal(contactHref({ label: 'Help desk', href: 'mailto:help@example.mil' }), 'mailto:help@example.mil');
  assert.equal(contactHref({ label: 'Help desk', href: 'https://help.example.mil/vantage' }), 'https://help.example.mil/vantage');
  assert.equal(contactHref({ label: 'Help desk', href: 'javascript:alert(1)' }), null);
  assert.equal(contactHref({ label: 'Help desk', href: 'http://help.example.mil' }), null, 'plain http is not linked');
  assert.equal(contactHref({ label: 'Help desk', href: 'mailto:not-an-address' }), null);
});

test('the Accessibility page says the films carry captions, and still owns that they have no audio description', () => {
  const source = readFileSync(join(PROJECT_ROOT, 'src/pages/public/TrustPages.tsx'), 'utf8');
  assert.doesNotMatch(source, /no caption track yet/);
  assert.match(source, /Every video also has English captions/);
  assert.match(source, /no audio description/);
});

// The Report library takes a report away as a PDF or a spreadsheet; a saved revision leaves by its own route, so what
// the page says about revisions is held to the formats that route has.
test('the public page and llms.txt say a report revision is exported only in the formats the application offers', () => {
  const source = (path: string) => readFileSync(join(PROJECT_ROOT, path), 'utf8');
  const offered = new Set([...source('server/routes/misc.ts').matchAll(/revisions\/:revision\/export\.(\w+)/g)].map((m) => m[1]));
  assert.deepEqual([...offered], ['txt'], 'a revision has one export, as text; if it gains another, the page may say so');
  const named: Array<[string, RegExp]> = [['txt', /\btext\b/i], ['csv', /\bCSV\b/i], ['pdf', /\bPDF\b/i], ['xlsx', /\b(workbook|spreadsheet|XLSX)\b/i], ['json', /\bJSON\b/i]];
  const tour = source('src/pages/public/ScreensTour.tsx').match(/function ReportPanel\(\)[\s\S]*?\n\}/)![0];
  const claims: Array<[string, string]> = [
    ...[...ROLES, ...FEATURES].map((item): [string, string] => ['landingCopy.ts', item.text]),
    ...[...ALSO, ...HOW, ...COMPARE].map((row): [string, string] => ['landingCopy.ts', row.join(' ')]),
    ...source('public/llms.txt').split('\n').map((line): [string, string] => ['llms.txt', line]),
    ...[...tour.matchAll(/\btext="([^"]*)"/g)].map((m): [string, string] => ['the Screens tour', m[1]]),
    ['the Export list in the Screens tour', `revision ${tour.match(/<b>Export<\/b>\s*(.*)/)![1].replace(/<[^>]*>/g, ' ')}`],
    ['the picture on the reports card', `revision ${source('src/pages/public/FeatureArt.tsx').match(/\n {2}reports: \([\s\S]*?\n {2}\),/)![0].replace(/<[^>]*>/g, ' ')}`],
  ];
  const about = claims.filter(([, text]) => /\brevisions?\b/i.test(text));
  assert.ok(about.length >= 4, 'the page still speaks of revisions');
  for (const [where, text] of about) {
    for (const [format, word] of named) if (!offered.has(format)) assert.doesNotMatch(text, word, `${where} says a revision is exported as ${format}`);
  }
});
