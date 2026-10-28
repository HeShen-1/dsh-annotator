import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BatchStore, sha256 } from './store.mjs';

export const name = 'dsh-annotator';
export const inject = ['connection', 'clientModules'];

export async function apply(ctx) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const home = process.env.DSH_HOME?.trim() || path.join(homedir(), '.dsh');
  const store = new BatchStore(path.join(home, 'annotator', 'originals-v1'));
  await store.init();
  const instanceId = randomUUID();
  const pins = JSON.parse(await readFile(path.join(root, 'lib/compatibility.json'), 'utf8'));
  const pluginClientSha256 = sha256(await readFile(path.join(root, 'lib/client.js')));
  const route = {
    path: '/api/annotator', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const input = await request.json();
        let result;
        switch (input.action) {
          case 'health': result = { instanceId, storagePath: store.root }; break;
          case 'status': {
            const graph = ctx.clientModules.graph();
            const hashes = {};
            for (const packageId of Object.keys(pins.modules)) {
              const file = ctx.clientModules.clientPath(packageId);
              hashes[packageId] = file ? sha256(await readFile(file)) : null;
            }
            const scopeDirectory = path.resolve(path.dirname(ctx.clientModules.clientPath('@deepseek-ai/dsh-client-modules')), '../..');
            const assets = {};
            for (const url of Object.keys(pins.assets)) {
              try { assets[url] = sha256(await readFile(path.join(scopeDirectory, 'dsh-web-frontend/dist', url.slice(1)))); }
              catch { assets[url] = null; }
            }
            const resources = {};
            if (!Array.isArray(input.urls) || input.urls.length > 32) throw new Error('Invalid runtime resource list');
            for (const url of input.urls) {
              if (typeof url !== 'string' || !url.startsWith('/plugins/??') || url.length > 16000) throw new Error('Invalid module resource');
              const response = await ctx.clientModules.fetchBundle(new Request('http://annotator.invalid' + url));
              if (response.status !== 200) throw new Error('Runtime module is unavailable');
              resources[url] = sha256(Buffer.from(await response.arrayBuffer()));
            }
            result = { instanceId, storagePath: store.root, release: graph.release, graph,
              modules: hashes, assets, resources, buildId: pins.buildId, pluginClientSha256, compatibleHost: graph.release?.version === pins.dshVersion &&
                Object.entries(pins.modules).every(([key, value]) => hashes[key] === value) && Object.entries(pins.assets).every(([key, value]) => assets[key] === value) };
            break;
          }
          case 'save': result = await store.save(input.batch); break;
          case 'read': result = { batch: await store.read(input.id), deliveries: await store.deliveries(input.id) }; break;
          case 'list': result = await store.list(); break;
          case 'record': result = await store.record(input.id, input.event); break;
          default: throw new Error('Unknown annotation action');
        }
        return Response.json({ ok: true, result }, { headers: { 'Cache-Control': 'no-store' } });
      } catch (error) {
        return Response.json({ ok: false, error: error.message }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      }
    },
  };
  ctx.effect(() => ctx.connection.fetch.register(route), 'annotator: own authenticated data route');
}
