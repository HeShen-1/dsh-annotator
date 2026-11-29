import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, lstat } from 'node:fs/promises';
import path from 'node:path';
import { crc32, inflateSync } from 'node:zlib';

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const assert = (value, message) => { if (!value) throw new Error(message); };
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const id = value => { assert(typeof value === 'string' && ID.test(value), 'Invalid batch identity'); return value; };

export function pngSize(bytes) {
  assert(bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Only PNG screenshot originals are accepted');
  assert(bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND', 'Incomplete PNG');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  assert(width > 0 && height > 0 && width * height <= 40000000, 'PNG exceeds 40 million pixels');
  assert(bytes[24] === 8 && [2, 6].includes(bytes[25]) && bytes[28] === 0, 'Use an 8-bit RGB/RGBA non-interlaced screenshot PNG');
  const data = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    assert(offset + length + 12 <= bytes.length, 'Incomplete PNG chunk');
    assert(crc32(bytes.subarray(offset + 4, offset + 8 + length)) === bytes.readUInt32BE(offset + length + 8), 'PNG checksum mismatch');
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT') data.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const stride = width * (bytes[25] === 2 ? 3 : 4) + 1;
  const decoded = inflateSync(Buffer.concat(data), { maxOutputLength: height * stride });
  assert(decoded.length === height * stride, 'Incomplete PNG pixels');
  return { width, height };
}

async function syncWrite(file, bytes) {
  const handle = await open(file, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}
// Directory fsync is a POSIX durability step: it makes the rename itself durable.
// Windows cannot open a directory as a file handle, and Node reports EPERM / EISDIR /
// EBADF instead, so the call is best-effort there — the renamed entries are still
// durable through NTFS metadata journaling. Everywhere else a failure is real and propagates.
const DIRECTORY_SYNC_UNSUPPORTED = new Set(['EPERM', 'EISDIR', 'EBADF', 'EINVAL', 'ENOTSUP']);
const syncIsBestEffort = () => process.platform === 'win32';
async function syncDirectory(dir) {
  let handle;
  try { handle = await open(dir, 'r'); }
  catch (error) { if (syncIsBestEffort() && DIRECTORY_SYNC_UNSUPPORTED.has(error.code)) return; throw error; }
  try { await handle.sync(); }
  catch (error) { if (!(syncIsBestEffort() && DIRECTORY_SYNC_UNSUPPORTED.has(error.code))) throw error; }
  finally { await handle.close(); }
}

/** Immutable standard PNGs + readable manifest. Delivery events live separately. */
export class BatchStore {
  constructor(root) { this.root = path.resolve(root); }

  async init() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    assert(!(await lstat(this.root)).isSymbolicLink(), 'Originals directory must not be a symlink');
  }

  async save(input) {
    await this.init();
    id(input.id);
    assert(text(input.target?.workspaceId, 1024) && text(input.target?.sessionId, 1024), 'A workspace and session are required');
    assert(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 32, 'Save 1–32 PNG screenshots per batch');
    let total = 0;
    const images = input.items.map((item, index) => {
      assert(typeof item.png === 'string' && item.png.length <= 112000000, 'Invalid image encoding');
      const bytes = Buffer.from(item.png, 'base64');
      assert(bytes.toString('base64') === item.png, 'Invalid image encoding');
      total += bytes.length;
      assert(total <= 80 * 1024 * 1024, 'Batch exceeds 80 MiB');
      const size = pngSize(bytes);
      assert(text(item.comment, 16000), 'Every screenshot requires a comment (maximum 16000 characters)');
      assert(item.capture && typeof item.capture === 'object' && !Array.isArray(item.capture), 'Capture context is required');
      const capture = JSON.parse(JSON.stringify(item.capture));
      assert(JSON.stringify(capture).length <= 16000, 'Capture context is too large');
      return { bytes, meta: { number: index + 1, file: `${String(index + 1).padStart(3, '0')}.png`, mediaType: 'image/png', ...size,
        bytes: bytes.length, sha256: sha256(bytes), comment: item.comment, capture } };
    });
    const content = { format: 'dsh-annotator/v1', id: input.id, target: { workspaceId: input.target.workspaceId, sessionId: input.target.sessionId }, items: images.map(i => i.meta) };
    const contentSha256 = sha256(JSON.stringify(content));
    const destination = path.join(this.root, input.id);
    try {
      const existing = await this.read(input.id);
      assert(existing.contentSha256 === contentSha256, 'Batch content changed; save under a new identity');
      return existing;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const staging = path.join(this.root, '.' + input.id + '-' + randomUUID());
    await mkdir(staging, { mode: 0o700 });
    try {
      for (const image of images) await syncWrite(path.join(staging, image.meta.file), image.bytes);
      const manifest = { ...content, contentSha256, savedAt: new Date().toISOString() };
      await syncWrite(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
      await syncDirectory(staging);
      await rename(staging, destination);
      await syncDirectory(this.root);
      // Success requires reading the durable bytes back, not a successful write call.
      return await this.read(input.id);
    } finally { await rm(staging, { recursive: true, force: true }); }
  }

  async read(batchId) {
    id(batchId);
    const directory = path.join(this.root, batchId);
    assert(!(await lstat(directory)).isSymbolicLink(), 'Invalid saved batch directory');
    const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
    assert(manifest.format === 'dsh-annotator/v1' && manifest.id === batchId && Array.isArray(manifest.items), 'Unsupported or corrupt saved batch');
    assert(manifest.items.length > 0 && manifest.items.length <= 32 && text(manifest.target?.workspaceId, 1024) && text(manifest.target?.sessionId, 1024), 'Incomplete saved batch identity or images');
    const { savedAt, contentSha256, ...content } = manifest;
    assert(sha256(JSON.stringify(content)) === contentSha256, 'Saved metadata digest mismatch');
    const items = [];
    for (const [index, item] of manifest.items.entries()) {
      assert(item.file === `${String(index + 1).padStart(3, '0')}.png` && item.number === index + 1, 'Invalid saved image order');
      const file = path.join(directory, item.file);
      assert(!(await lstat(file)).isSymbolicLink(), 'Invalid saved image link');
      const bytes = await readFile(file);
      const size = pngSize(bytes);
      assert(bytes.length === item.bytes && sha256(bytes) === item.sha256 && size.width === item.width && size.height === item.height, 'Saved original is missing or corrupt');
      items.push({ ...item, png: bytes.toString('base64') });
    }
    return { ...manifest, items };
  }

  async list() {
    await this.init();
    const results = [];
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !ID.test(entry.name)) continue;
      try {
        const batch = await this.read(entry.name);
        results.push({ id: batch.id, target: batch.target, savedAt: batch.savedAt, count: batch.items.length, contentSha256: batch.contentSha256 });
      } catch (error) { results.push({ id: entry.name, error: error.message }); }
    }
    return results.sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? ''));
  }

  async record(batchId, event) {
    const batch = await this.read(batchId);
    assert(['started', 'untouched', 'registered', 'delivered', 'uncertain'].includes(event.state), 'Invalid delivery state');
    assert(event.contentSha256 === batch.contentSha256, 'Delivery does not match saved content');
    const record = { ...event, at: new Date().toISOString(), batchId };
    assert(JSON.stringify(record).length <= 32000, 'Delivery record is too large');
    const handle = await open(path.join(this.root, batchId, 'delivery.jsonl'), 'a', 0o600);
    try { await handle.writeFile(JSON.stringify(record) + '\n'); await handle.sync(); } finally { await handle.close(); }
    return record;
  }

  async deliveries(batchId) {
    id(batchId);
    try { return (await readFile(path.join(this.root, batchId, 'delivery.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
}
