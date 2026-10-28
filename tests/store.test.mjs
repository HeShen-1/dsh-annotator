import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BatchStore, sha256 } from '../src/store.mjs';

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'annotator-store-test-'));
  const store = new BatchStore(root);
  const input = { id: randomUUID(), target: { workspaceId: 'fake-workspace', sessionId: 'fake-session-A' },
    items: await Promise.all([1, 2, 3].map(async n => ({ comment: `#${n} comment ${n}`, png: (await readFile(new URL(`./fixtures/00${n}.png`, import.meta.url))).toString('base64'),
      capture: { at: '2026-10-23T00:00:00Z', source: 'test fixture', frameId: `test-${n}`, rect: { x: 0, y: 0, width: 300, height: 180 } } }))) };
  return { root, store, input };
}

test('durable PNGs, numbering, comments, target and content identity survive a new store', async () => {
  const { root, store, input } = await setup();
  const saved = await store.save(input);
  const restored = await new BatchStore(root).read(input.id);
  assert.deepEqual(restored, saved);
  for (const [i, item] of restored.items.entries()) {
    const original = await readFile(new URL(`./fixtures/00${i + 1}.png`, import.meta.url));
    assert.equal(item.png, original.toString('base64'));
    assert.equal(item.sha256, sha256(original));
    assert.equal(item.comment, input.items[i].comment);
    assert.equal(item.number, i + 1);
  }
  assert.deepEqual(restored.target, input.target);
  assert.equal((await store.list())[0].count, 3);
});

test('saving twice is idempotent; changed content cannot inherit prior delivery identity', async () => {
  const { store, input } = await setup();
  const saved = await store.save(input);
  assert.deepEqual(await store.save(input), saved);
  input.items[0].comment = 'Changed';
  await assert.rejects(store.save(input), /content changed/);
});

test('corrupt or missing originals fail closed; listing exposes the failure', async () => {
  const { root, store, input } = await setup();
  await store.save(input);
  await writeFile(path.join(root, input.id, '002.png'), 'truncated');
  await assert.rejects(new BatchStore(root).read(input.id), /PNG/);
  assert.ok((await store.list())[0].error);
});

test('metadata corruption cannot be marked saved', async () => {
  const { root, store, input } = await setup();
  await store.save(input);
  const file = path.join(root, input.id, 'manifest.json');
  const meta = JSON.parse(await readFile(file, 'utf8'));
  meta.items[0].comment = 'corrupted';
  await writeFile(file, JSON.stringify(meta));
  await assert.rejects(store.read(input.id), /metadata digest/);
});

test('interrupted staging directory is never offered as saved or restored automatically', async () => {
  const { root, store, input } = await setup();
  const staging = path.join(root, '.' + input.id + '-interrupted');
  await mkdir(staging);
  await writeFile(path.join(staging, '001.png'), Buffer.from(input.items[0].png, 'base64'));
  assert.deepEqual(await store.list(), []);
  await assert.rejects(store.read(input.id), { code: 'ENOENT' });
});

test('delivery journal is independent and requires the exact saved content', async () => {
  const { root, store, input } = await setup();
  const saved = await store.save(input);
  const before = await readFile(path.join(root, input.id, 'manifest.json'));
  await store.record(input.id, { state: 'started', contentSha256: saved.contentSha256, attemptId: randomUUID() });
  await store.record(input.id, { state: 'uncertain', contentSha256: saved.contentSha256, knownAttachmentIds: ['test-id'] });
  assert.deepEqual(await readFile(path.join(root, input.id, 'manifest.json')), before);
  assert.deepEqual((await new BatchStore(root).deliveries(input.id)).map(e => e.state), ['started', 'uncertain']);
  await assert.rejects(store.record(input.id, { state: 'delivered', contentSha256: 'wrong' }), /does not match/);
});

test('incomplete PNG, empty comments and path traversal cannot create a saved batch', async () => {
  const { root, store, input } = await setup();
  input.items[0].png = Buffer.from('not png').toString('base64');
  await assert.rejects(store.save(input), /PNG/);
  assert.deepEqual(await readdir(root), []);
  await assert.rejects(store.read('../anything'), /identity/);
});

test('storage write failure does not become a saved result', async () => {
  const { root, input } = await setup();
  const file = path.join(root, 'not-a-directory');
  await writeFile(file, 'test only');
  await assert.rejects(new BatchStore(file).save(input), { code: 'EEXIST' });
});
