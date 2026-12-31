import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib';

export interface ZipEntry { name: string; data: Buffer | string; modified?: Date }

const dosTime = (d: Date) => ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff;
const dosDate = (d: Date) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

export function buildZip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/^\/+/, ''), 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const deflated = deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw) >>> 0;
    const when = entry.modified || new Date();
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime(when), 10); local.writeUInt16LE(dosDate(when), 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(method, 10);
    dir.writeUInt16LE(dosTime(when), 12); dir.writeUInt16LE(dosDate(when), 14); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(name.length, 28); dir.writeUInt16LE(0, 30); dir.writeUInt16LE(0, 32); dir.writeUInt16LE(0, 34); dir.writeUInt16LE(0, 36); dir.writeUInt32LE(0, 38); dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += local.length + name.length + body.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, ...central, end]);
}

export function listZip(buf: Buffer): string[] {
  const names: string[] = [];
  const endIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  // An end record cut short is no directory, as readZip has it: what it would list cannot be read.
  if (endIdx < 0 || endIdx + 22 > buf.length) return names;
  let p = buf.readUInt32LE(endIdx + 16);
  const count = buf.readUInt16LE(endIdx + 10);
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const n = buf.readUInt16LE(p + 28); const extra = buf.readUInt16LE(p + 30); const comment = buf.readUInt16LE(p + 32);
    names.push(buf.subarray(p + 46, p + 46 + n).toString('utf8'));
    p += 46 + n + extra + comment;
  }
  return names;
}

export interface ZipLimits {
  maxEntries?: number; maxEntryBytes?: number; maxTotalBytes?: number;
  /** What the person calls the file they chose, and what to do with one that arrived damaged. A workbook unless said. */
  file?: { name: string; again: string };
}

export class ZipError extends Error {
  constructor(message: string) { super(message); this.name = 'ZipError'; }
}

export function readZip(buf: Buffer, limits: ZipLimits = {}): Map<string, Buffer> {
  const maxEntries = limits.maxEntries ?? 512;
  const maxEntryBytes = limits.maxEntryBytes ?? 64 * 1024 * 1024;
  const maxTotalBytes = limits.maxTotalBytes ?? 128 * 1024 * 1024;
  const out = new Map<string, Buffer>();
  // A refusal names the file as the person knows it: a personal export is no workbook, and is not saved again from Excel.
  const it = limits.file?.name ?? 'workbook';
  const again = limits.file ? ` ${limits.file.again}` : '';
  const resave = limits.file ? again : ' Save it again from Excel and upload that.';

  const endIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endIdx < 0 || endIdx + 22 > buf.length) throw new ZipError(`This is not a readable ${it}. The archive has no directory.${again}`);
  const count = buf.readUInt16LE(endIdx + 10);
  if (count > maxEntries) throw new ZipError(`This ${it} holds ${count} parts, more than the ${maxEntries} we will open.`);

  let p = buf.readUInt32LE(endIdx + 16);
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError(`This ${it} is damaged. Its directory does not line up.${again}`);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const checksum = buf.readUInt32LE(p + 16);
    const compressed = buf.readUInt32LE(p + 20);
    const uncompressed = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x1) throw new ZipError(`This ${it} is password protected. Remove the protection and upload it again.`);
    // The sizes in the directory are the file's own claim. They refuse an honest oversized part early, but the
    // budget below is charged with what each part really expands to, so a file that understates its sizes
    // cannot expand past the limit.
    if (uncompressed > maxEntryBytes) throw new ZipError(`One part of this ${it} expands to ${uncompressed} bytes, past the limit we will read.`);
    // A way out is a ".." segment or a rooted path; two dots inside a name ("proof..pdf") are only a name.
    if (name.split(/[\\/]/).includes('..') || /^[\\/]/.test(name)) throw new ZipError(`This ${it} contains an unsafe part name: ${name}`);

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) throw new ZipError(`This ${it} is damaged. A part header is missing.${again}`);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    if (start + compressed > buf.length) throw new ZipError(`This ${it} is damaged. A part runs past the end of the file.${again}`);
    const body = buf.subarray(start, start + compressed);
    const budget = Math.min(maxEntryBytes, maxTotalBytes - total);
    let data: Buffer;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) {
      try { data = inflateRawSync(body, { maxOutputLength: Math.max(budget, 1) }); }
      catch (e) {
        if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ZipError(`This ${it} expands past the size limit we will read.`);
        throw new ZipError(`This ${it} could not be read. The part "${name}" did not decompress.${again}`);
      }
    } else throw new ZipError(`This ${it} uses a compression method we do not read (${method}).`);
    if (data.length > budget) throw new ZipError(`This ${it} expands past the size limit we will read.`);
    // The directory holds each part's CRC-32. Damage can leave a part that still decompresses, to fewer rows or other
    // text: without this it would be read as if it were whole. A part that does not match is refused, never read in part.
    if ((crc32(data) >>> 0) !== checksum) throw new ZipError(`This ${it} is damaged. The part "${name}" does not match its checksum.${resave}`);
    total += data.length;
    out.set(name, data);
  }
  return out;
}
