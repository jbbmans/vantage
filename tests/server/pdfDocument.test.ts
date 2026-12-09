import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPdf, pdfBytes } from '../../server/lib/pdfDocument.ts';
import { pdfDraws, pdfText } from '../../server/lib/winAnsi.ts';

/** What the four PDF builders share: the document's properties, its bytes, and the text its fonts draw. */

const margins = { top: 54, bottom: 54, left: 54, right: 54 };
/** The Info dictionary's keys in the order the file holds them. */
const infoKeys = (pdf: Buffer) => {
  const raw = pdf.toString('latin1');
  const info = /\/Info (\d+) 0 R/.exec(raw.slice(raw.lastIndexOf('\ntrailer\n')))?.[1];
  const dict = new RegExp(`\\n${info} 0 obj\\n<<\\n([\\s\\S]*?)\\n>>\\nendobj`).exec(raw)?.[1] ?? '';
  return dict.split('\n').map((line) => line.split(' ')[0]);
};

test('a document carries its properties in one order, and one not given is left out', async () => {
  const plain = await pdfBytes(newPdf({ margins, title: 'Title', subject: 'Subject' }), () => undefined);
  assert.deepEqual(infoKeys(plain), ['/Producer', '/Creator', '/CreationDate', '/Title', '/Author', '/Subject']);
  const full = await pdfBytes(newPdf({ margins, title: 'Title', subject: 'Subject', keywords: 'counseling', created: new Date('2026-11-01T15:00:00.000Z') }), () => undefined);
  assert.deepEqual(infoKeys(full), ['/Producer', '/Creator', '/CreationDate', '/Title', '/Author', '/Subject', '/Keywords']);
  assert.ok(full.toString('latin1').includes('(D:20261101150000Z)'), 'the creation date given');
});

test('a PDF is its bytes only once the document ends, and a drawing that throws rejects with nothing left unheard', async () => {
  const doc = newPdf({ margins, title: 'Title', subject: 'Subject' });
  const realEnd = doc.end.bind(doc);
  let end!: () => void;
  const ended = new Promise<void>((resolve) => { end = resolve; });
  doc.end = () => { end(); return doc; };
  let settled = false;
  const bytes = pdfBytes(doc, () => { doc.text('Held'); }).then((pdf) => { settled = true; return pdf; });
  await ended;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'held at its end');
  realEnd();
  // 1.7: a tagged file, which PDF 1.3 has no word for.
  assert.ok((await bytes).toString('latin1').startsWith('%PDF-1.7'));

  const unheard: unknown[] = [];
  const listen = (reason: unknown) => unheard.push(reason);
  process.on('unhandledRejection', listen);
  try {
    await assert.rejects(pdfBytes(newPdf({ margins, title: 'T', subject: 'S' }), () => { throw new Error('drawn wrong'); }), /drawn wrong/);
    await assert.rejects(pdfBytes(newPdf({ margins, title: 'T', subject: 'S' }), async () => { await Promise.resolve(); throw new Error('drawn late'); }), /drawn late/);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unheard, []);
  } finally {
    process.off('unhandledRejection', listen);
  }
});

test('a text keeps exactly the characters the PDF fonts draw, and nothing else', () => {
  const differ: string[] = [];
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const ch = String.fromCodePoint(code);
    if (pdfDraws(ch) !== (pdfText(ch) === ch)) differ.push(code.toString(16));
  }
  assert.deepEqual(differ, []);
});
