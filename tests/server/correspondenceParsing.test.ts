import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sanitizeEmailHtml, htmlToText } from '../../server/lib/sanitizeHtml.ts';
import { parseEml, parseAddresses, looksLikeOutlookMsg, EmlError } from '../../server/lib/eml.ts';

test('a script in an email body never survives, and neither does its text', () => {
  const out = sanitizeEmailHtml('<p>Before</p><script>fetch("https://evil.example/steal")</script><p>After</p>');
  assert.ok(!out.html.includes('script'));
  assert.ok(!out.html.includes('evil.example'), 'the script body is dropped whole, not escaped into the page');
  assert.ok(out.html.includes('Before') && out.html.includes('After'));
  assert.equal(out.blockedActiveContent, true);
});

test('an event handler attribute is removed while the element it was on stays readable', () => {
  const out = sanitizeEmailHtml('<p onclick="alert(1)" onmouseover="alert(2)">Read me</p>');
  assert.ok(!out.html.includes('onclick') && !out.html.includes('onmouseover'));
  assert.ok(out.html.includes('Read me'));
  assert.equal(out.blockedActiveContent, true);
});

test('a javascript: link is refused, an https: link is kept and cannot reach back', () => {
  const bad = sanitizeEmailHtml('<a href="javascript:alert(1)">click</a>');
  assert.ok(!bad.html.includes('javascript:'));
  assert.equal(bad.blockedActiveContent, true);
  assert.ok(bad.html.includes('click'), 'the words stay even when the link does not');

  const good = sanitizeEmailHtml('<a href="https://www.marines.mil/">the order</a>');
  assert.ok(good.html.includes('href="https://www.marines.mil/"'));
  assert.match(good.html, /rel="noopener noreferrer nofollow"/);
  assert.match(good.html, /target="_blank"/);
});

test('a remote image is blocked, because loading it tells the sender when the mail was opened', () => {
  const out = sanitizeEmailHtml('<p>Hello</p><img src="https://tracker.example/pixel.gif?id=abc" width="1" height="1">');
  assert.ok(!out.html.includes('tracker.example'));
  assert.equal(out.blockedRemoteImages, true);
  assert.match(out.html, /image blocked/);
});

test('an inline data image is kept, because its bytes are already in the message', () => {
  const src = 'data:image/png;base64,iVBORw0KGgo=';
  const out = sanitizeEmailHtml(`<img src="${src}" alt="a chart">`);
  assert.ok(out.html.includes(src));
  assert.ok(out.html.includes('a chart'));
  assert.equal(out.blockedRemoteImages, false);
});

test('style, iframe and form content are dropped whole', () => {
  const out = sanitizeEmailHtml('<style>body{background:url(https://x.example/y)}</style><iframe src="https://x.example"></iframe><form action="https://x.example"><input name="password"></form><p>ok</p>');
  assert.ok(!out.html.includes('x.example'));
  assert.ok(!out.html.includes('password'));
  assert.ok(out.html.includes('ok'));
  assert.equal(out.blockedActiveContent, true);
});

test('a conditional comment cannot smuggle markup through', () => {
  const out = sanitizeEmailHtml('<!--[if mso]><script>bad()</script><![endif]--><p>visible</p>');
  assert.ok(!out.html.includes('bad()'));
  assert.ok(out.html.includes('visible'));
});

test('unclosed and mis-nested tags come back as well-formed markup', () => {
  const out = sanitizeEmailHtml('<div><p>one<div><strong>two');
  assert.equal((out.html.match(/<div>/g) || []).length, (out.html.match(/<\/div>/g) || []).length);
  assert.equal((out.html.match(/<strong>/g) || []).length, (out.html.match(/<\/strong>/g) || []).length);
});

test('an inline style is dropped, so an email cannot repaint the page around it', () => {
  const out = sanitizeEmailHtml('<p style="position:fixed;top:0;left:0;width:100vw;height:100vh;background:#fff">covering</p>');
  assert.ok(!out.html.includes('style='));
  assert.ok(out.html.includes('covering'));
});

test('ordinary formatting an email actually uses is preserved', () => {
  const out = sanitizeEmailHtml('<p><strong>Subject:</strong> ULO review</p><table><tr><th scope="col">Doc</th><td colspan="2">ULO-1</td></tr></table><ul><li>one</li></ul>');
  assert.ok(out.html.includes('<strong>'));
  assert.ok(out.html.includes('<table>'));
  assert.ok(out.html.includes('colspan="2"'));
  assert.ok(out.html.includes('<li>'));
  assert.equal(out.blockedActiveContent, false);
});

test('a tag that has no content takes away only itself, never the words after it', () => {
  // Mail programs put these in the middle of a message: Apple Mail a <meta> before what it quotes, a web page's copied text a <link>.
  const after = (tag: string) => sanitizeEmailHtml(`<div>The ULO is closed.</div>${tag}<div>Please deobligate $2,500 by Friday.</div>`);
  for (const tag of ['<meta charset="utf-8">', '<meta charset="utf-8"/>', '<link rel="stylesheet" href="https://x.example/a.css">', '<base href="https://x.example/">', '<input type="checkbox" name="password">', '<embed src="https://x.example/a.swf">']) {
    const out = after(tag);
    assert.equal(out.html, '<div>The ULO is closed.</div><div>Please deobligate $2,500 by Friday.</div>', tag);
    assert.equal(out.blockedActiveContent, tag.startsWith('<embed'), tag);
  }
  // A head need not be closed: the body closes it. What only a head holds is still dropped whole.
  assert.equal(sanitizeEmailHtml('<html><head><title>Mail</title><style>p{color:red}</style><body><p>Words</p></body></html>').html, '<p>Words</p>');
  assert.equal(sanitizeEmailHtml('<html><head><title>Mail</title></head><body><p>Words</p></body></html>').html, '<p>Words</p>');
});

test('a ">" inside a quoted value belongs to the value', () => {
  assert.equal(
    sanitizeEmailHtml('<p>See <a title="Part 2 > Part 1" href="https://www.marines.mil/a">the order</a>.</p>').html,
    '<p>See <a title="Part 2 &gt; Part 1" href="https://www.marines.mil/a" rel="noopener noreferrer nofollow" target="_blank">the order</a>.</p>',
  );
  // An apostrophe that is no value's quote ends nothing, and a quote never closed reaches no further than its own tag.
  assert.equal(sanitizeEmailHtml("<p don't>One</p><p>It's two</p>").html, "<p>One</p><p>It's two</p>");
  assert.equal(sanitizeEmailHtml('<p title="never closed>One</p><p>Two</p>').html, '<p>One</p><p>Two</p>');
  assert.equal(htmlToText('<p title="a > b">One</p><!-- not > words --><p>Two</p>'), 'One\n\nTwo');
  // A "<" that starts no tag is a character, and takes nothing after it away.
  assert.equal(sanitizeEmailHtml('<p>Aged < 90 days, over > $500</p>').html, '<p>Aged &lt; 90 days, over &gt; $500</p>');
  assert.equal(htmlToText('<p>Aged < 90 days, over > $500</p>'), 'Aged < 90 days, over > $500');
});

test('plain text falls out of HTML readably', () => {
  assert.equal(htmlToText('<p>Line one</p><p>Line two</p>'), 'Line one\n\nLine two');
  assert.equal(htmlToText('<p>a &amp; b</p>'), 'a & b');
  assert.ok(!htmlToText('<script>secret()</script><p>shown</p>').includes('secret'));
  assert.equal(htmlToText('<p>shown</p><script>secret()'), 'shown', 'a script never closed runs to the end, as in the sanitizer');
});

const eml = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');

test('a simple message yields its headers, addresses and body', () => {
  const parsed = parseEml(eml([
    'Message-ID: <abc123@example.mil>',
    'Date: Tue, 12 May 2026 14:03:00 -0400',
    'From: "Rivera, Ana" <ana.rivera@example.mil>',
    'To: vendor@contractor.example, "Nguyen, Bao" <bao.nguyen@example.mil>',
    'Cc: g8@example.mil',
    'Subject: Supporting document for ULO-0264',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Please send the signed receiving report for ULO-0264.',
    '',
    'Very respectfully,',
    'Rivera',
  ]));
  assert.equal(parsed.messageId, 'abc123@example.mil');
  assert.equal(parsed.subject, 'Supporting document for ULO-0264');
  assert.deepEqual(parsed.from, { name: 'Rivera, Ana', email: 'ana.rivera@example.mil' });
  assert.deepEqual(parsed.to.map((a) => a.email), ['vendor@contractor.example', 'bao.nguyen@example.mil']);
  assert.deepEqual(parsed.cc.map((a) => a.email), ['g8@example.mil']);
  assert.match(parsed.text, /signed receiving report/);
  assert.ok(parsed.date?.startsWith('2026-05-12'));
});

test('a multipart message gives both the text and the HTML alternative', () => {
  const parsed = parseEml(eml([
    'From: sender@example.mil',
    'Subject: Two parts',
    'Content-Type: multipart/alternative; boundary="XYZ"',
    '',
    '--XYZ',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'the plain version',
    '--XYZ',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>the <b>html</b> version</p>',
    '--XYZ--',
    '',
  ]));
  assert.match(parsed.text, /the plain version/);
  assert.match(parsed.html, /<b>html<\/b>/);
});

test('a message with parts gives every part, with spaces after a boundary or its end cut off', () => {
  const lines = (space: string) => [
    'From: sender@example.mil', 'Subject: Two parts', 'Content-Type: multipart/alternative; boundary="XYZ"', '', 'Not part of the message.',
    `--XYZ${space}`, 'Content-Type: text/plain', '', 'the plain version', `--XYZ${space}`, 'Content-Type: text/html', '', '<p>the html version</p>',
  ];
  const both = (parsed: ReturnType<typeof parseEml>) => [parsed.text, parsed.html];
  const whole = ['the plain version', '<p>the html version</p>'];
  assert.deepEqual(both(parseEml(eml([...lines(''), '--XYZ--', 'Not part of it either.', '']))), whole);
  assert.deepEqual(both(parseEml(eml([...lines('  '), '--XYZ-- ', '']))), whole);
  assert.deepEqual(both(parseEml(eml(lines('')))), whole);
});

test('only words are read as words: a meeting request and a sheet in the message are named beside it', () => {
  const parsed = parseEml(eml([
    'From: a@b.mil', 'Subject: Weekly ULO review', 'Content-Type: multipart/mixed; boundary="M"', '',
    '--M', 'Content-Type: text/plain', '', 'Bring your aged documents.',
    '--M', 'Content-Type: text/calendar; method=REQUEST', '', 'BEGIN:VCALENDAR', 'END:VCALENDAR',
    '--M', 'Content-Type: text/csv; name="aged.csv"', 'Content-Disposition: inline; filename="aged.csv"', '', 'Document,Amount',
    '--M--', '',
  ]));
  assert.equal(parsed.text, 'Bring your aged documents.');
  assert.deepEqual(parsed.attachments.map((a) => [a.filename, a.contentType]), [['attachment', 'text/calendar'], ['aged.csv', 'text/csv']]);
});

test('quoted-printable and base64 bodies decode, including non-ASCII', () => {
  const qp = parseEml(eml([
    'From: a@b.mil', 'Subject: QP', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '',
    'Total was =E2=82=AC1,200 =\r\nand rising',
  ]));
  assert.match(qp.text, /€1,200 and rising/);

  const b64 = parseEml(eml([
    'From: a@b.mil', 'Subject: B64', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from('decoded body text', 'utf8').toString('base64'),
  ]));
  assert.equal(b64.text.trim(), 'decoded body text');
});

test('an encoded subject reads as words, not as an encoding', () => {
  const parsed = parseEml(eml(['From: a@b.mil', 'Subject: =?UTF-8?B?UsOpc3Vtw6kgb2YgZnVuZGluZw==?=', '', 'body']));
  assert.equal(parsed.subject, 'Résumé of funding');
});

test('a folded header is read as one value', () => {
  const parsed = parseEml(eml([
    'From: a@b.mil',
    'Subject: A subject that continues',
    '  onto the next line',
    '', 'body',
  ]));
  assert.equal(parsed.subject, 'A subject that continues onto the next line');
});

test('an attachment is recorded by name, type, size and hash, and its bytes are not kept', () => {
  const payload = Buffer.from('%PDF-1.4 pretend receiving report', 'utf8');
  const parsed = parseEml(eml([
    'From: a@b.mil', 'Subject: With an attachment', 'Content-Type: multipart/mixed; boundary="M"', '',
    '--M', 'Content-Type: text/plain', '', 'see attached',
    '--M', 'Content-Type: application/pdf; name="receiving-report.pdf"', 'Content-Disposition: attachment; filename="receiving-report.pdf"', 'Content-Transfer-Encoding: base64', '',
    payload.toString('base64'),
    '--M--', '',
  ]));
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.attachments[0].filename, 'receiving-report.pdf');
  assert.equal(parsed.attachments[0].contentType, 'application/pdf');
  assert.equal(parsed.attachments[0].sizeBytes, payload.length);
  assert.equal(parsed.attachments[0].sha256.length, 64);
  assert.ok(!JSON.stringify(parsed).includes('pretend receiving report'), 'attachment bytes never travel with the parsed message');
});

test('an attachment keeps the name it was sent under, and its own size and hash however it was encoded', () => {
  const sheet = 'Document,Amount\r\nM12345,"1,250.00"\r\n';
  const attached = (disposition: string, encoding: string, body: string) => parseEml(eml([
    'From: a@b.mil', 'Subject: Sheet', 'Content-Type: multipart/mixed; boundary="M"', '',
    '--M', 'Content-Type: text/plain', '', 'See attached.',
    '--M', 'Content-Type: text/csv', `Content-Disposition: ${disposition}`, `Content-Transfer-Encoding: ${encoding}`, '', body, '--M--', '',
  ])).attachments[0];
  const base64 = Buffer.from(sheet).toString('base64');
  const hash = createHash('sha256').update(sheet).digest('hex');
  for (const [encoding, body] of [['base64', base64], ['7bit', sheet], ['quoted-printable', sheet.replace('Amount', '=41mou=\r\nnt')]]) {
    const { sizeBytes, sha256 } = attached('attachment; filename="ulo.csv"', encoding, body);
    assert.deepEqual([sizeBytes, sha256], [sheet.length, hash], encoding);
  }
  // Long names and names with accents are sent in pieces or by their bytes (RFC 2231).
  const names: Array<[string, string]> = [
    ["attachment; filename*=UTF-8''R%C3%A9sum%C3%A9%20of%20ULOs.csv", 'Résumé of ULOs.csv'],
    ["attachment; filename*=iso-8859-1'en'R%E9sum%E9.csv", 'Résumé.csv'],
    ['attachment; filename*0="Unliquidated obligations "; filename*1="for September.csv"', 'Unliquidated obligations for September.csv'],
    ["attachment; filename*1*=%A9sum.csv; filename*0*=UTF-8''R%C3", 'Résum.csv'],
    ["attachment; filename=\"Resume.csv\"; filename*=UTF-8''R%C3%A9sum%C3%A9.csv", 'Résumé.csv'],
    ['attachment; filename="=?UTF-8?B?UsOpc3Vtw6kuY3N2?="', 'Résumé.csv'],
  ];
  for (const [disposition, name] of names) assert.equal(attached(disposition, 'base64', base64).filename, name, disposition);
});

test('the reply chain headers are kept, so a thread is joined by identity rather than by subject', () => {
  const parsed = parseEml(eml([
    'From: a@b.mil', 'Subject: Re: ULO-0264', 'Message-ID: <second@x>', 'In-Reply-To: <first@x>', 'References: <root@x> <first@x>', '', 'reply body',
  ]));
  assert.equal(parsed.inReplyTo, 'first@x');
  assert.deepEqual(parsed.references, ['root@x', 'first@x']);
});

test('a file that is not an email fails as a value with a message a person can act on', () => {
  assert.throws(() => parseEml(Buffer.from('just some text with no headers at all')), (e: Error) => e instanceof EmlError);
  assert.throws(
    () => parseEml(eml(['X-Random: 1', 'Y-Random: 2', '', 'body'])),
    (e: Error) => e instanceof EmlError && /saved email/i.test(e.message),
  );
});

test('an Outlook .msg is recognised so the message can say what to do instead', () => {
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(32)]);
  assert.equal(looksLikeOutlookMsg(ole), true);
  assert.equal(looksLikeOutlookMsg(Buffer.from('From: a@b.mil\r\n\r\nbody')), false);
});

test('address parsing handles a comma inside a display name', () => {
  const parsed = parseAddresses('"Bolger, Evan" <evan@example.mil>, plain@example.mil');
  assert.deepEqual(parsed, [
    { name: 'Bolger, Evan', email: 'evan@example.mil' },
    { name: null, email: 'plain@example.mil' },
  ]);
});

test('a message body carrying hostile HTML is safe once sanitized', () => {
  const parsed = parseEml(eml([
    'From: attacker@elsewhere.example', 'Subject: Please review', 'Content-Type: text/html; charset=utf-8', '',
    '<p onclick="steal()">Urgent</p><img src="https://tracker.example/p.gif"><script>steal()</script>',
  ]));
  const safe = sanitizeEmailHtml(parsed.html);
  assert.ok(!safe.html.includes('steal'));
  assert.ok(!safe.html.includes('tracker.example'));
  assert.equal(safe.blockedActiveContent, true);
  assert.equal(safe.blockedRemoteImages, true);
  assert.ok(safe.html.includes('Urgent'));
});
