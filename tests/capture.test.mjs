import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScreenCapture, localPageAddress } from '../src/client/capture.mjs';

function track() {
  const listeners = new Set();
  return { readyState: 'live', muted: false, label: 'test source', settings: { width: 100, height: 80, displaySurface: 'browser' },
    getSettings() { return { ...this.settings }; }, stopped: 0, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn),
    stop() { this.stopped++; this.readyState = 'ended'; }, ended() { for (const fn of [...listeners]) fn(); }, listeners };
}
const streamOf = tracks => ({ getTracks: () => tracks, getVideoTracks: () => tracks });
const fakeDocument = { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) };

test('a late grant is stopped and cannot resurrect a finished capture', async () => {
  let grant, calls = 0;
  const capture = new ScreenCapture(() => {}, () => { calls++; return new Promise(resolve => { grant = resolve; }); });
  const started = capture.start();
  capture.stop();
  const tracks = [track(), track()];
  grant(streamOf(tracks));
  assert.equal(await started, false);
  assert.equal(calls, 1);
  assert.ok(tracks.every(t => t.stopped === 1));
  assert.equal(capture.stream, null);
  assert.equal(capture.state, 'stopped');
});

test('permission rejection never becomes sharing', async () => {
  const capture = new ScreenCapture(() => {}, async () => { throw new Error('denied'); });
  await assert.rejects(capture.start(), /denied/);
  assert.equal(capture.state, 'stopped');
});

test('explicit stop and track ended both clean every track; an old callback cannot stop a new grant', async () => {
  globalThis.document = fakeDocument;
  const first = [track(), track()], second = [track()];
  let calls = 0;
  const capture = new ScreenCapture(() => {}, async () => streamOf(++calls === 1 ? first : second));
  assert.equal(await capture.start(), true);
  const oldEnded = [...first[0].listeners][0];
  capture.stop();
  assert.ok(first.every(t => t.stopped === 1 && t.listeners.size === 0));
  assert.equal(await capture.start(), true);
  oldEnded();
  assert.equal(capture.state, 'sharing');
  second[0].ended();
  assert.equal(capture.state, 'stopped');
  assert.equal(second[0].stopped, 1);
  assert.equal(calls, 2);
});

test('snapshot timeout fails instead of reusing an earlier picture; a late bitmap is closed', async () => {
  globalThis.document = fakeDocument;
  let complete, closed = 0;
  globalThis.ImageCapture = class { grabFrame() { return new Promise(resolve => { complete = resolve; }); } };
  const capture = new ScreenCapture(() => {}, async () => streamOf([track()]));
  await capture.start();
  await assert.rejects(capture.frame(), /无法取得画面/);
  complete({ width: 100, height: 80, close() { closed++; } });
  await Promise.resolve();
  assert.equal(closed, 1);
  assert.equal(capture.pending.size, 0);
  capture.stop();
});

test('five static snapshots invoke the track API each time without requiring a video callback', async () => {
  globalThis.document = fakeDocument;
  let calls = 0, closed = 0;
  const source = track();
  globalThis.ImageCapture = class {
    constructor(t) { assert.equal(t, source); }
    async grabFrame() { calls++; return { width: 100, height: 80, close() { closed++; } }; }
  };
  const capture = new ScreenCapture(() => {}, async () => streamOf([source]));
  await capture.start();
  const ids = new Set();
  for (let i = 0; i < 5; i++) {
    const frame = await capture.frame();
    assert.equal(frame.context.method, 'image-capture');
    assert.deepEqual(frame.context.frame, { width: 100, height: 80 });
    ids.add(frame.context.frameId);
  }
  assert.equal(calls, 5); assert.equal(closed, 5); assert.equal(ids.size, 5);
  capture.stop();
});

for (const change of ['stop', 'mute', 'resize']) test(`pending snapshot cannot complete after ${change}`, async () => {
  globalThis.document = fakeDocument;
  let complete, closed = 0;
  globalThis.ImageCapture = class { grabFrame() { return new Promise(resolve => { complete = resolve; }); } };
  const source = track(), capture = new ScreenCapture(() => {}, async () => streamOf([source]));
  await capture.start();
  const pending = capture.frame();
  const rejected = assert.rejects(pending, /已结束|已变化|不可用/);
  if (change === 'stop') capture.stop();
  if (change === 'mute') source.muted = true;
  if (change === 'resize') source.settings.width = 120;
  complete({ width: 100, height: 80, close() { closed++; } });
  await rejected; await Promise.resolve();
  assert.equal(closed, 1); assert.equal(capture.pending.size, 0);
  capture.stop();
});

test('missing capability and native errors fail without a cached-frame fallback', async () => {
  const capture = new ScreenCapture(() => {}, async () => streamOf([track()]));
  await capture.start();
  delete globalThis.ImageCapture;
  await assert.rejects(capture.frame(), /缺少按需快照/);
  globalThis.ImageCapture = class { async grabFrame() { throw new Error('native unavailable'); } };
  await assert.rejects(capture.frame(), /native unavailable/);
  assert.equal(capture.pending.size, 0);
  capture.stop();
});

test('local page checks reject external destinations, credentials and the DSH origin', () => {
  assert.equal(localPageAddress('http://127.0.0.1:5173/test', 'http://127.0.0.1:43120'), 'http://127.0.0.1:5173/test');
  for (const value of ['https://example.com', 'http://example.com:5173', 'http://user:secret@localhost:5173', 'http://127.0.0.1:43120', 'javascript:alert(1)'])
    assert.throws(() => localPageAddress(value, 'http://127.0.0.1:43120'));
});

test('region capture waits for crop acknowledgement and refuses a different source', async () => {
  globalThis.CropTarget = { fromElement: async element => element };
  const source = track(), element = {};
  let acknowledge;
  source.cropTo = target => { assert.equal(target, element); return new Promise(resolve => { acknowledge = resolve; }); };
  const capture = new ScreenCapture(() => {}, async () => streamOf([source]));
  const started = capture.start(element);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(capture.state, 'permission');
  acknowledge(); assert.equal(await started, true); capture.stop();
  const wrong = track(); wrong.cropTo = async () => { throw Error('target not in captured tab'); };
  const refused = new ScreenCapture(() => {}, async () => streamOf([wrong]));
  await assert.rejects(refused.start(element), /DSH 所在标签页/);
  assert.equal(refused.state, 'stopped'); assert.ok(wrong.stopped);
});

test('unsupported region capture and screen sharing cannot silently fall back to a whole-screen image', async () => {
  delete globalThis.CropTarget;
  let requested = 0;
  const capture = new ScreenCapture(() => {}, async () => { requested++; return streamOf([track()]); });
  await assert.rejects(capture.start({}), /不支持网页区域/); assert.equal(requested, 0);
  globalThis.CropTarget = { fromElement: async e => e };
  const screen = track(); screen.settings.displaySurface = 'monitor';
  const screenCapture = new ScreenCapture(() => {}, async () => streamOf([screen]));
  await assert.rejects(screenCapture.start({}), /不能选择窗口或整个屏幕/); assert.ok(screen.stopped);
});

test('stopping during crop acknowledgement does not resurrect sharing', async () => {
  globalThis.CropTarget = { fromElement: async e => e };
  let acknowledge;
  const source = track(); source.cropTo = () => new Promise(resolve => { acknowledge = resolve; });
  const capture = new ScreenCapture(() => {}, async () => streamOf([source]));
  const started = capture.start({});
  await Promise.resolve(); await Promise.resolve();
  capture.stop(); acknowledge();
  assert.equal(await started, false); assert.equal(capture.state, 'stopped'); assert.ok(source.stopped);
});

test('first cropped frame adopts delayed dimensions, but still rejects a changed source and later resize', async () => {
  globalThis.document = fakeDocument;
  globalThis.CropTarget = { fromElement: async e => e };
  const source = track(); source.cropTo = async () => {};
  globalThis.ImageCapture = class { async grabFrame() {
    source.settings.width -= 10;
    return { width: source.settings.width, height: 80, close() {} };
  } };
  const capture = new ScreenCapture(() => {}, async () => streamOf([source]));
  await capture.start({});
  const frame = await capture.frame(); assert.equal(frame.canvas.width, 90); assert.equal(frame.context.source.settings.width, 90);
  await assert.rejects(capture.frame(), /已变化/); capture.stop();
  const changed = track(); changed.cropTo = async () => {};
  globalThis.ImageCapture = class { async grabFrame() { changed.settings.deviceId = 'another-tab'; return { width:100,height:80,close(){} }; } };
  const another = new ScreenCapture(() => {}, async () => streamOf([changed]));
  await another.start({}); await assert.rejects(another.frame(), /已变化/); another.stop();
});

test('an empty native snapshot rejection is a failure, never an undefined successful frame', async () => {
  const capture = new ScreenCapture(() => {}, async () => streamOf([track()]));
  globalThis.ImageCapture = class { grabFrame() { return Promise.reject(); } };
  await capture.start(); await assert.rejects(capture.frame(), /未返回可用画面/); capture.stop();
});
