import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { existsSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import type { Request, RequestHandler, Response } from 'express';

/**
 * Compression for what the server sends that is the same for everybody: the built scripts and styles, and the HTML
 * documents. The service must not depend on a proxy in front of it to do this: on a host with none, the application's
 * first load is 893 KB as built and about 235 KB compressed.
 *
 * Answers to /api are left alone. They are small, they differ per person, and compressing a body that mixes a person's
 * own data with text another party can choose is how a response's length leaks what is in it.
 */
type Encoding = 'br' | 'gzip';
const SUFFIX: Record<Encoding, string> = { br: '.br', gzip: '.gz' };

/** What this browser takes, Brotli before gzip. */
function encodingFor(req: Request): Encoding | null {
  if (req.acceptsEncodings('br')) return 'br';
  if (req.acceptsEncodings('gzip')) return 'gzip';
  return null;
}

/**
 * Serves the compressed copy of a built file where the build left one beside it (`app.js.br`, `app.js.gz`) and the
 * browser takes it. It rewrites the request to the copy and lets the static handler after it send the file, so caching
 * and ranges behave as for any other file. The copies are read once: a build's files never change while it runs.
 */
export function precompressed(root: string): RequestHandler {
  const copies = new Map<string, Set<Encoding>>();
  if (existsSync(root)) {
    for (const name of readdirSync(root)) {
      const encoding: Encoding | null = name.endsWith('.br') ? 'br' : name.endsWith('.gz') ? 'gzip' : null;
      if (!encoding) continue;
      const original = name.slice(0, -SUFFIX[encoding].length);
      copies.set(original, (copies.get(original) ?? new Set<Encoding>()).add(encoding));
    }
  }
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let name: string;
    try { name = decodeURIComponent(req.path.slice(1)); } catch { return next(); }
    const have = copies.get(name);
    if (!have) return next();
    res.vary('Accept-Encoding');
    const encoding = encodingFor(req);
    if (!encoding || !have.has(encoding)) return next();
    const query = req.url.slice(req.path.length);
    req.url = `${req.path}${SUFFIX[encoding]}${query}`;
    res.setHeader('Content-Encoding', encoding);
    // Named here, by the file asked for: the static handler would otherwise type the answer by the copy's suffix.
    res.type(extname(name));
    return next();
  };
}

/** The compressed forms of each document already sent, so each is compressed once. A handful of documents, at most. */
const kept = new Map<string, Partial<Record<Encoding, Buffer>>>();
const KEEP_AT_MOST = 64;
/** Below this a document gains nothing worth the header. */
const SMALLEST_WORTH_IT = 1024;

function compress(text: string, encoding: Encoding): Buffer {
  return encoding === 'br'
    ? brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text) } })
    : gzipSync(text, { level: 9 });
}

/** Sends an HTML document, compressed where the browser takes it. The documents hold nothing about the person asking. */
export function sendDocument(req: Request, res: Response, html: string): Response {
  res.type('html');
  res.vary('Accept-Encoding');
  const encoding = html.length >= SMALLEST_WORTH_IT ? encodingFor(req) : null;
  if (!encoding) return res.send(html);
  let forms = kept.get(html);
  if (!forms) {
    forms = {};
    if (kept.size < KEEP_AT_MOST) kept.set(html, forms);
  }
  const body = (forms[encoding] ??= compress(html, encoding));
  res.setHeader('Content-Encoding', encoding);
  return res.send(body);
}
