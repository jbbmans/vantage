import { createHash } from 'node:crypto';
import type { MessageAttachment as EmlAttachment } from '../../shared/api/correspondence.ts';

export class EmlError extends Error {
  constructor(message: string) { super(message); this.name = 'EmlError'; }
}

export interface EmlAddress { name: string | null; email: string }

export interface ParsedEmail {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subject: string;
  from: EmlAddress | null;
  to: EmlAddress[];
  cc: EmlAddress[];
  date: string | null;
  text: string;
  html: string;
  attachments: EmlAttachment[];
}

function headerLines(block: string): string[] {
  const out: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1] += ` ${line.trim()}`;
    else out.push(line);
  }
  return out.filter(Boolean);
}

function parseHeaders(block: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of headerLines(block)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = rawHeaderText(line.slice(idx + 1).trim());
    const list = map.get(key);
    if (list) list.push(value); else map.set(key, [value]);
  }
  return map;
}

// The source is read as latin1, but raw 8-bit header values (RFC 6532; Gmail, saved .eml) are UTF-8.
// Re-read them as UTF-8, keeping latin1 when the bytes are not valid UTF-8.
function rawHeaderText(value: string): string {
  if (!/[\x80-\xff]/.test(value)) return value;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'binary')); }
  catch { return value; }
}

const ENCODED_WORD = /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g;
const ENCODED_RUN = /=\?[^?]+\?[bBqQ]\?[^?]*\?=(?:\s+=\?[^?]+\?[bBqQ]\?[^?]*\?=)*/g;

function wordBytes(encoding: string, text: string): Buffer {
  return encoding.toLowerCase() === 'b'
    ? Buffer.from(text, 'base64')
    : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9a-fA-F]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'binary');
}

// Whitespace between adjacent encoded-words is folding, not text (RFC 2047 6.2), so a run of words is
// decoded as one; same-charset bytes are joined first because mailers split multibyte characters across words.
function decodeWords(input: string): string {
  return input.replace(ENCODED_RUN, (run) => {
    let out = ''; let charset = ''; let bytes: Buffer[] = [];
    const flush = () => { if (bytes.length) out += decodeBuffer(Buffer.concat(bytes), charset); bytes = []; };
    for (const [, wordCharset, encoding, text] of run.matchAll(ENCODED_WORD)) {
      if (wordCharset.toLowerCase() !== charset) { flush(); charset = wordCharset.toLowerCase(); }
      bytes.push(wordBytes(encoding, text));
    }
    flush();
    return out;
  });
}

function decodeBuffer(bytes: Buffer, charset: string | undefined): string {
  const label = (charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(label === 'us-ascii' ? 'utf-8' : label, { fatal: false }).decode(bytes); }
  catch { return bytes.toString('utf8'); }
}

/** A part's own bytes, whatever they were encoded in to travel. */
function bytesOf(raw: string, encoding: string | undefined): Buffer {
  const kind = (encoding || '7bit').trim().toLowerCase();
  if (kind === 'base64') return Buffer.from(raw.replace(/\s+/g, ''), 'base64');
  if (kind === 'quoted-printable') {
    const unfolded = raw.replace(/=\r?\n/g, '');
    const bytes = Buffer.allocUnsafe(unfolded.length);
    let length = 0;
    for (let i = 0; i < unfolded.length; i += 1) {
      if (unfolded[i] === '=' && /^[0-9a-fA-F]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
        bytes[length++] = parseInt(unfolded.slice(i + 1, i + 3), 16);
        i += 2;
      } else bytes[length++] = unfolded.charCodeAt(i) & 0xff;
    }
    return bytes.subarray(0, length);
  }
  return Buffer.from(raw, 'binary');
}

export function parseAddresses(value: string | undefined): EmlAddress[] {
  if (!value) return [];
  const entries: string[] = [];
  // Split on commas that are not inside quotes, angle brackets or (comments).
  let depth = 0; let parens = 0; let quoted = false; let current = '';
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '<') depth += 1;
    else if (!quoted && ch === '>') depth -= 1;
    else if (!quoted && ch === '(') parens += 1;
    else if (!quoted && ch === ')') parens -= 1;
    if (ch === ',' && !quoted && depth <= 0 && parens <= 0) { entries.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) entries.push(current);
  return entries.map((entry) => {
    const angled = /<([^>]+)>/.exec(entry);
    // `addr (Comment Name)`: the trailing comment is the display name, not part of the address.
    const comment = angled ? null : /\(([^()]*)\)\s*$/.exec(entry);
    const email = (angled ? angled[1] : comment ? entry.slice(0, comment.index) : entry).trim().replace(/^["']|["']$/g, '');
    const name = angled ? decodeWords(entry.slice(0, angled.index).trim()).replace(/^["']|["']$/g, '')
      : comment ? decodeWords(comment[1].trim()) : '';
    return { name: name || null, email: email.toLowerCase() };
  }).filter((a) => a.email.includes('@'));
}

const paramOf = (header: string | undefined, key: string): string | undefined => {
  if (!header) return undefined;
  const m = new RegExp(`${key}\\s*=\\s*("([^"]*)"|([^;\\s]+))`, 'i').exec(header);
  return m ? (m[2] ?? m[3]) : undefined;
};

/**
 * A file's name as its sender gave it: in words, by the bytes of its letters (name*=UTF-8''R%C3%A9sum%C3%A9), or cut into
 * numbered pieces (name*0=…; name*1=…). Long names and names with accents are sent in the last two ways (RFC 2231).
 */
function fileNameOf(header: string | undefined, key: string): string | undefined {
  const pieces = [...(header || '').matchAll(new RegExp(`[;\\s]${key}\\*(\\d{0,3})(\\*?)\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'gi'))]
    .map(([, at, bytes, quoted, bare]) => ({ at: Number(at), byBytes: !at || Boolean(bytes), value: quoted ?? bare }))
    .sort((a, b) => a.at - b.at);
  if (!pieces.length) return decodeWords(paramOf(header, key) || '') || undefined;
  let charset: string | undefined;
  return decodeBuffer(Buffer.concat(pieces.map(({ byBytes, value }, i) => {
    if (!byBytes) return Buffer.from(value);
    const [stated, name] = (i === 0 && /^([^']*)'[^']*'/.exec(value)) || ['', undefined];
    charset = name || charset;
    return Buffer.from(value.slice(stated.length).replace(/%([0-9a-f]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'binary');
  })), charset);
}

interface Part { headers: Map<string, string[]>; body: string }

/** What stands between a message's boundaries, up to the closing one, or to the end of a message cut off before it. Spaces may follow a boundary. */
function splitParts(body: string, boundary: string): string[] {
  const marker = `--${boundary}`;
  const [, ...rest] = body.split(new RegExp(`(?:\\r?\\n)?${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(--)?[ \\t]*(?:\\r?\\n|$)`));
  // Each boundary leaves two: whether it was the closing one, and what follows it.
  const parts: string[] = [];
  for (let i = 0; i < rest.length && rest[i] !== '--'; i += 2) parts.push(rest[i + 1]);
  return parts;
}

function walk(part: Part, out: { text: string[]; html: string[]; attachments: EmlAttachment[] }, depth = 0) {
  if (depth > 12) return;
  const contentType = part.headers.get('content-type')?.[0] || 'text/plain';
  const disposition = part.headers.get('content-disposition')?.[0] || '';
  const encoding = part.headers.get('content-transfer-encoding')?.[0];
  const mime = contentType.split(';')[0].trim().toLowerCase();

  if (mime.startsWith('multipart/')) {
    const boundary = paramOf(contentType, 'boundary');
    if (!boundary) return;
    for (const chunk of splitParts(part.body, boundary)) {
      const split = chunk.indexOf('\r\n\r\n') !== -1 ? chunk.indexOf('\r\n\r\n') : chunk.indexOf('\n\n');
      const headerBlock = split === -1 ? '' : chunk.slice(0, split);
      const body = split === -1 ? chunk : chunk.slice(split).replace(/^\r?\n\r?\n/, '');
      walk({ headers: parseHeaders(headerBlock), body }, out, depth + 1);
    }
    return;
  }

  const bytes = bytesOf(part.body, encoding);
  if ((mime === 'text/html' || mime === 'text/plain') && !/attachment/i.test(disposition)) {
    out[mime === 'text/html' ? 'html' : 'text'].push(decodeBuffer(bytes, paramOf(contentType, 'charset')));
    return;
  }
  // Whatever else it carries is named beside its words: a file, or what a mail program reads for itself (a meeting
  // request). An image that has no name is a part of the page it stands in.
  const filename = fileNameOf(disposition, 'filename') || fileNameOf(contentType, 'name');
  if (!filename && mime.startsWith('image/') && !/attachment/i.test(disposition)) return;
  out.attachments.push({
    filename: (filename || 'attachment').slice(0, 255),
    contentType: mime.slice(0, 120),
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
}

export function parseEml(buffer: Buffer, limits: { maxBytes?: number } = {}): ParsedEmail {
  const maxBytes = limits.maxBytes ?? 20 * 1024 * 1024;
  if (buffer.length > maxBytes) throw new EmlError(`That message is ${Math.round(buffer.length / 1_048_576)} MB, past the limit Vantage reads.`);
  const source = buffer.toString('binary');
  const breakIndex = source.indexOf('\r\n\r\n') !== -1 ? source.indexOf('\r\n\r\n') : source.indexOf('\n\n');
  if (breakIndex === -1) throw new EmlError('This does not look like a saved email. It has no header block.');

  const headers = parseHeaders(source.slice(0, breakIndex));
  if (!headers.has('from') && !headers.has('subject') && !headers.has('date')) {
    throw new EmlError('This does not look like a saved email. Save the message as .eml and try again.');
  }

  const collected = { text: [] as string[], html: [] as string[], attachments: [] as EmlAttachment[] };
  walk({ headers, body: source.slice(breakIndex).replace(/^\r?\n\r?\n/, '') }, collected);

  const dateHeader = headers.get('date')?.[0];
  const parsedDate = dateHeader ? new Date(dateHeader) : null;

  return {
    messageId: (headers.get('message-id')?.[0] || '').replace(/^<|>$/g, '') || null,
    inReplyTo: (headers.get('in-reply-to')?.[0] || '').replace(/^<|>$/g, '') || null,
    references: (headers.get('references')?.[0] || '').split(/\s+/).map((r) => r.replace(/^<|>$/g, '')).filter(Boolean),
    subject: decodeWords(headers.get('subject')?.[0] || '(no subject)').slice(0, 500),
    from: parseAddresses(headers.get('from')?.[0])[0] || null,
    to: parseAddresses(headers.get('to')?.[0]),
    cc: parseAddresses(headers.get('cc')?.[0]),
    date: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null,
    text: collected.text.join('\n\n').trim(),
    html: collected.html.join('\n').trim(),
    attachments: collected.attachments.slice(0, 50),
  };
}

export function looksLikeOutlookMsg(buffer: Buffer): boolean {
  return buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
}
