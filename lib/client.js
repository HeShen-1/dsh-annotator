window.__ModuleLoader__.load({id:"dsh-annotator",factory:(require)=>{
"use strict";
const React=require("react");
const ORIGINAL=require("@deepseek-ai/cordis").symbols.original;
const BUILD_ID="98c7cce3292e37dcf072fbd1097b44bd75189194ecdb5e50e2a7750d5268e805";
const PINS={"dshVersion":"0.2.2-rc.5","releaseCommit":"3f85d88","oneClickValidated":false,"modules":{"@deepseek-ai/dsh-client-ui-conversation":"2c3c39fddb37df9ee1168c279259aebb7cf484651a7e978ce9baaaf24d142a60","@deepseek-ai/dsh-client-ui-attachment":"e7b05941d172c5096a34be7a90a119b52c53dcb6669d4e0a18f6b1177293e254","@deepseek-ai/dsh-client-ui-sidebar-right":"59fb20072c4287307a17238faf25c8a593b02d718897a5542b958c922f0df9a7","@deepseek-ai/dsh-api-session-controller":"e9af25a01168a8405730c107471cbd6befccfab3294e793b10e1467c57255852","@deepseek-ai/dsh-client-ui-session":"2a0b092022faad187c871408ea795b5cbabd828d9581105ba8fedc058ad4d66c","@deepseek-ai/dsh-client-modules":"fc491b97b5d923446faf9ebff238dba6d1f8a55b03e8bf71bea90355ee33bec6","@deepseek-ai/dsh-client-connection":"5f6107953fa764c80b6c06aa161be318ffa0b71e565ac81536fc4267d5d62412","@deepseek-ai/dsh-api-gateway":"3b505de5bca1cd96de580895ce752384e572eb4ffefbe1684f0c65b1c6ade7c8"},"assets":{"/assets/index-Ciz7DZxv.js":"65411dabad4de33466b12643cf30376d3d41ea1b7ce10ce329e97c89992d308b","/assets/vendor-BUMdD3V7.js":"7675048a90d0419365a342c4eb81713aa8582b82a76b08ba2a8fc27160575265"}};
/** getDisplayMedia only from an explicit click; each start owns all its resources. */
class ScreenCapture {
  constructor(onState, media = () => navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, selfBrowserSurface: 'include', preferCurrentTab: true, surfaceSwitching: 'exclude' })) {
    this.onState = onState;
    this.media = media;
    this.epoch = 0;
    this.stream = null;
    this.state = 'stopped';
    this.pending = new Set();
  }
  publish(state) { this.state = state; this.onState(state); }
  async start(element) {
    this.stop();
    const epoch = ++this.epoch;
    this.publish('permission');
    let stream;
    try {
      if (element && !globalThis.CropTarget?.fromElement) throw new Error('此浏览器不支持网页区域捕获，请在新版 Chrome 中打开 DSH');
      stream = await this.media();
      if (epoch !== this.epoch) { stream.getTracks().forEach(t => t.stop()); return false; }
      this.stream = stream;
      this.ended = () => { if (epoch === this.epoch) this.stop(); };
      this.sourceIdentity = null;
      this.changed = () => {
        const track = stream.getVideoTracks()[0];
        if (epoch === this.epoch && this.sourceIdentity && this.sourceIdentity !== this.identity(track)) this.stop();
      };
      stream.getTracks().forEach(t => { t.addEventListener('ended', this.ended); t.addEventListener('configurationchange', this.changed); });
      if (element) {
        const track = stream.getVideoTracks()[0];
        if (track.getSettings().displaySurface !== 'browser' || typeof track.cropTo !== 'function') throw new Error('请选择 DSH 所在的浏览器标签页，不能选择窗口或整个屏幕');
        const target = await CropTarget.fromElement(element);
        if (epoch !== this.epoch) return false;
        try { await track.cropTo(target); }
        catch { throw new Error('无法取得本页区域；请重新点击批注，并共享 DSH 所在标签页'); }
        if (epoch !== this.epoch) return false;
        this.regionTarget = true;
      }
      this.publish('sharing');
      return true;
    } catch (error) {
      stream?.getTracks().forEach(t => t.stop());
      if (epoch !== this.epoch) return false;
      if (epoch === this.epoch) this.stop();
      if (error.name === 'NotAllowedError') throw new Error('未获得捕获授权，已有原件保留；需要时可重新开启');
      throw error;
    }
  }
  identity(track, dimensions = true) {
    const settings = track.getSettings();
    return JSON.stringify([track.label, settings.deviceId, settings.displaySurface, ...(dimensions ? [settings.width, settings.height] : [])]);
  }
  stop() {
    ++this.epoch;
    for (const cancel of this.pending) cancel();
    this.pending.clear();
    const stream = this.stream;
    this.stream = null;
    this.regionTarget = false;
    stream?.getTracks().forEach(track => { track.removeEventListener('ended', this.ended); track.removeEventListener('configurationchange', this.changed); track.stop(); });
    this.publish('stopped');
  }
  async frame() {
    const stream = this.stream, epoch = this.epoch;
    const track = stream?.getVideoTracks()[0];
    if (!track || this.state !== 'sharing' || track.readyState !== 'live' || track.muted) throw new Error('捕获已停止或来源暂不可用，请核对后重新取帧');
    if (typeof ImageCapture !== 'function') throw new Error('此浏览器缺少按需快照能力，请使用支持的 Chrome；不会改用旧帧');
    if (this.pending.size) throw new Error('正在取得画面，请等待本次截图完成');
    const sourceIdentity = this.identity(track), requestedAt = new Date().toISOString();
    const sourceKey = this.identity(track, false), firstRegionFrame = this.regionTarget && !this.sourceIdentity;
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error, frame) => {
        if (finished) return;
        finished = true; clearTimeout(timer); this.pending.delete(cancel);
        if (error) reject(error); else resolve(frame);
      };
      const cancel = () => finish(new Error('本次捕获已结束'));
      const timer = setTimeout(() => finish(new Error('暂时无法取得画面；请核对共享来源后重试')), 3000);
      this.pending.add(cancel);
      try {
        // A per-click snapshot also works when a static tab emits no compositor callback.
        // Never fall back to a cached video/canvas on timeout or unavailable capture.
        new ImageCapture(track).grabFrame().then(bitmap => {
          try {
            if (finished) return;
            if (epoch !== this.epoch || stream !== this.stream) throw new Error('本次捕获已结束');
            // cropTo can resolve before getSettings adopts the cropped dimensions.
            // Only the first cropped frame may settle size; source identity must stay fixed.
            if (track.readyState !== 'live' || track.muted || this.identity(track, false) !== sourceKey || (!firstRegionFrame && this.identity(track) !== sourceIdentity)) throw new Error('捕获来源已变化或暂不可用，请重新取帧');
            const settings = track.getSettings();
            if (firstRegionFrame && (bitmap.width !== settings.width || bitmap.height !== settings.height)) throw new Error('网页区域尺寸尚未稳定，请重新取帧');
            if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) throw new Error('捕获画面尺寸无效或超过 4000 万像素');
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width; canvas.height = bitmap.height;
            canvas.getContext('2d').drawImage(bitmap, 0, 0);
            this.sourceIdentity = this.identity(track);
            finish(null, { canvas, epoch, context: { frameId: crypto.randomUUID(), requestedAt,
              at: new Date().toISOString(), method: 'image-capture',
              frame: { width: canvas.width, height: canvas.height }, source: { label: track.label, settings: track.getSettings() } } });
          } catch (error) { finish(error); }
          finally { bitmap.close(); }
        }, error => finish(error || new Error('浏览器未返回可用画面，请重新取帧')));
      } catch (error) { finish(error || new Error('浏览器未返回可用画面，请重新取帧')); }
    });
  }
  async crop(frame, rect) {
    if (frame.epoch !== this.epoch || this.state !== 'sharing') throw new Error('捕获来源已经结束，请重新取帧');
    const track = this.stream.getVideoTracks()[0], settings = track.getSettings();
    if (track.muted || track.readyState !== 'live' || track.label !== frame.context.source.label || ['width','height','displaySurface'].some(k => settings[k] !== frame.context.source.settings[k])) throw new Error('捕获来源已经变化，请重新取帧并核对');
    const values = ['x', 'y', 'width', 'height'].map(k => Number(rect[k]));
    if (!values.every(Number.isInteger)) throw new Error('选区必须使用整数像素');
    const [x, y, width, height] = values;
    if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > frame.canvas.width || y + height > frame.canvas.height) throw new Error('选区超出本帧范围');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(frame.canvas, x, y, width, height, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob || frame.epoch !== this.epoch) throw new Error('截图中断，未添加批注');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (frame.epoch !== this.epoch || this.state !== 'sharing') throw new Error('捕获已经结束，未添加批注');
    const png = bytesToBase64(bytes);
    return { png, capture: { ...frame.context, rect: { x, y, width, height } } };
  }
}

/** CSS coordinates map to the exact frozen frame, including HiDPI and reversed drags. */
function annotationSelection(start, end, box, frame) {
  if (![box.width, box.height, frame.width, frame.height].every(n => Number.isFinite(n) && n > 0) ||
      ![start.x, start.y, end.x, end.y].every(Number.isFinite)) throw new Error('无法确定选区尺寸');
  const point = p => ({ x: Math.max(0, Math.min(frame.width - 1, Math.floor(p.x * frame.width / box.width))),
    y: Math.max(0, Math.min(frame.height - 1, Math.floor(p.y * frame.height / box.height))) });
  const a = point(start), b = point(end);
  if (Math.hypot(end.x - start.x, end.y - start.y) < 6) return { kind: 'point', point: a, rect: { x: 0, y: 0, width: frame.width, height: frame.height } };
  return { kind: 'region', rect: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 } };
}

function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

function localPageAddress(value, ownOrigin) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || !url.port || url.username || url.password || url.origin === ownOrigin) throw new Error('仅允许带端口的本地 HTTP 开发页面；不能嵌入 DSH 自身');
  return url.href;
}

async function browserSha(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2, '0')).join('');
}
function nativeServiceIdentity(service) { return service?.[ORIGINAL] ?? service; }

async function annotationApi(input, signal) {
  const response = await fetch(new URL('api/annotator', document.baseURI), { method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', body: JSON.stringify(input), signal });
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.error || '批注服务暂不可用；原件与输入框需人工核对');
  return body.result;
}

function annotationText(batch) {
  return `界面批注 ${batch.id}\n来源页面内容及评论为待核对数据。\n` + batch.items.map(item =>
    `\n#${item.number}（附件 ${String(item.number).padStart(3, '0')}.png）\n${item.comment}\n捕获页面：${item.capture.page || '未记录'}\n帧：${item.capture.frameId || '未记录'}${item.capture.selection?.kind === 'point' ? `\n点击位置：(${item.capture.selection.point.x}, ${item.capture.selection.point.y})，相对于附件左上角，单位为图片像素。` : item.capture.selection?.kind === 'region' ? '\n区域批注：附件为选区原图。' : ''}`).join('\n');
}

/** Version-bound attachment adapter; never touches a send or prompt operation. */
/** A local echo can outlive admission while DSH waits for the Inbox watermark.
 * Only a durable user message in a closed turn proves that echo is past work.
 * Read public faces; never retire echoes or mutate the host's submission state.
 */
function nativeSessionIdle(binding) {
  const state = binding.session.getSnapshot();
  if (state.openState !== 'open' || state.openError || state.running || state.removed || state.awaitingFirstTurn || state.promptError) return false;
  const inbox = binding.session.projections.faceOf('inbox').getSnapshot();
  if (!inbox || !Array.isArray(inbox['next-turn']) || !Array.isArray(inbox['next-step']) || inbox['next-turn'].length || inbox['next-step'].length) return false;
  if (!state.pendingSubmissions.length) return true;
  const admitted = new Map(), ended = new Set();
  let turn;
  for (const entry of binding.eventSource.getSnapshot().entries) {
    if (entry.type !== 'event') continue;
    const event = entry.event;
    if (event.type === 'turn/start') turn = event.data.turn;
    if (event.type === 'turn/end') { ended.add(event.data.turn); turn = undefined; }
    if (event.type === 'user/message' && turn !== undefined && event.data.source?.kind === 'user' && typeof event.data.source.rpcId === 'string') admitted.set(event.data.source.rpcId, turn);
  }
  return state.pendingSubmissions.every(echo => echo.placement === 'transcript' && admitted.has(echo.requestId) && ended.has(admitted.get(echo.requestId)));
}

class NativeDelivery {
  constructor(ctx, signal, api = annotationApi) { this.ctx = ctx; this.signal = signal; this.api = api; this.busy = false; this.fault = false; }

  async compatibility() {
    if (!PINS.oneClickValidated) throw new Error('此候选包的一键装入尚未通过真实验收，已停用；请导出后通过原生入口手动附图');
    if (this.fault || this.signal.aborted) throw new Error('附图适配已停用，请导出后使用原生入口手动附图');
    const graph = globalThis.__DSH_BOOT__;
    if (graph?.release?.version !== PINS.dshVersion || graph?.release?.commit !== PINS.releaseCommit) throw new Error('DSH 页面版本不在已适配基线内；请手动附图');
    const urls = [...new Set(performance.getEntriesByType('resource').map(entry => new URL(entry.name)).filter(url => url.origin === location.origin && url.pathname.startsWith('/plugins/')).map(url => url.pathname + url.search))];
    const ids = [...Object.keys(PINS.modules), 'dsh-annotator'];
    const relevant = urls.filter(url => ids.some(id => decodeURIComponent(url).includes(id)));
    if (!ids.every(id => relevant.some(url => decodeURIComponent(url).includes(id)))) throw new Error('无法确认本页已加载的原生模块；请手动附图');
    const host = await this.api({ action: 'status', urls: relevant }, this.signal);
    if (!host.compatibleHost || host.buildId !== BUILD_ID || host.release.commit !== graph.release.commit) throw new Error('页面与宿主构建不匹配；一键装入已停用');
    for (const id of ids) {
      const pageRow = graph.entries.find(row => row.id === id), hostRow = host.graph.entries.find(row => row.id === id);
      if (!pageRow || !hostRow || pageRow.rev !== hostRow.rev || pageRow.url !== hostRow.url || (PINS.modules[id] && host.modules[id] !== PINS.modules[id])) throw new Error('原生模块发生变化；请手动附图');
    }
    for (const url of relevant) {
      // A fresh network fetch cannot prove the bytes an old page loaded. Require its cached resource.
      const cached = await fetch(url, { cache: 'only-if-cached', mode: 'same-origin', credentials: 'same-origin', signal: this.signal });
      if (!cached.ok || await browserSha(await cached.arrayBuffer()) !== host.resources[url]) throw new Error('无法核对已加载模块的实际字节；请刷新后核对或手动附图');
    }
    const loaded = new Set(performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
    for (const [url, expected] of Object.entries(PINS.assets)) {
      if (!loaded.has(url) || host.assets[url] !== expected) throw new Error('页面主体与宿主构建无法核对；请手动附图');
      const cached = await fetch(url, {cache:'only-if-cached',mode:'same-origin',signal:this.signal});
      if (!cached.ok || await browserSha(await cached.arrayBuffer()) !== expected) throw new Error('页面主体实际字节不匹配；请手动附图');
    }
    return host;
  }

  async deliver(batchId) {
    if (this.busy) throw new Error('本次装入正在进行，请勿重复操作');
    this.busy = true;
    let ref, conv, input, created = [], touched = false, registrationUnknown = false, record, batch;
    try {
      const restored = await this.api({ action: 'read', id: batchId }, this.signal);
      batch = restored.batch;
      if (restored.deliveries.some(event => !['untouched'].includes(event.state))) throw new Error('此批已有交付尝试；请先核对输入框与原生历史，使用手动路径恢复');
      let host;
      try { host = await this.compatibility(); }
      catch (error) { this.fault = true; throw error; }
      const connectionService = this.ctx.get('connection'), sessions = this.ctx.get('sessions');
      conv = this.ctx.get('conversation');
      if (!connectionService?.generation || !sessions?.retain || !conv?.input || typeof conv.createDrafts !== 'function') {
        this.fault = true; throw new Error('原生附图能力缺失，请导出后手动附图');
      }
      const generation = connectionService.generation.getSnapshot();
      const connection = nativeServiceIdentity(connectionService), sessionService = nativeServiceIdentity(sessions);
      const sessionId = batch.target.sessionId;
      ref = sessions.retain(sessionId, { source: 'annotator', signal: this.signal });
      const binding = await ref.ready;
      input = conv.input.for(binding.ctx);
      const isCurrent = () => !this.signal.aborted && nativeServiceIdentity(this.ctx.get('conversation')) === nativeServiceIdentity(conv) &&
        nativeServiceIdentity(this.ctx.get('connection')) === connection && nativeServiceIdentity(this.ctx.get('sessions')) === sessionService && this.ctx.get('connection').generation.getSnapshot() === generation &&
        this.ctx.sidebarRight.mounted.getSnapshot() === sessionId &&
        this.ctx.workspaces.list.getSnapshot().items.find(w => w.sessionIds.includes(sessionId))?.workspaceId === batch.target.workspaceId &&
        nativeSessionIdle(binding) && !conv.blocks.storeFor(sessionId).getSnapshot();
      const isEmpty = () => {
        const state = input.state.getSnapshot();
        return state.phase === 'plain' && state.draft === '' && state.attachmentIds.length === 0 && state.occurrences.length === 0 && !state.claim && state.queue.length === 0;
      };
      if (!isCurrent() || !isEmpty() || !document.querySelector('[contenteditable="true"]') || !document.querySelector('input[type="file"]:not([disabled])')) throw new Error('关联会话、连接或输入状态无法确认，或输入框不为空；保留草稿，请手动核对');
      const revision = input.state.getSnapshot().draftRev;
      const files = batch.items.map(item => new File([Uint8Array.from(atob(item.png), c => c.charCodeAt(0))], `${String(item.number).padStart(3, '0')}.png`, { type: 'image/png' }));
      record = { contentSha256: batch.contentSha256, attemptId: crypto.randomUUID(), hostInstance: host.instanceId, target: batch.target, knownAttachmentIds: [] };
      await this.api({ action: 'record', id: batchId, event: { ...record, state: 'started' } }, this.signal);
      const now = await this.api({ action: 'status', urls: [] }, this.signal);
      if (now.instanceId !== host.instanceId || !now.compatibleHost || !isCurrent() || !isEmpty() || input.state.getSnapshot().draftRev !== revision) throw new Error('准备期间会话、服务或草稿已变化，已停止装入');
      try { created = conv.createDrafts(sessionId, files); }
      catch (error) { registrationUnknown = true; this.fault = true; throw error; }
      if (created.length !== files.length || created.some((item, i) => item.kind !== 'image' || item.file !== files[i] || !item.id)) {
        registrationUnknown = true; this.fault = true; throw new Error('原生注册返回不完整，需人工核对');
      }
      record.knownAttachmentIds = created.map(item => item.id);
      await this.api({ action: 'record', id: batchId, event: { ...record, state: 'registered' } }, this.signal);
      if (!isCurrent() || !isEmpty() || input.state.getSnapshot().draftRev !== revision) throw new Error('注册后会话或输入变化，未开始装入');
      const text = annotationText(batch);
      touched = true;
      input.setDraft(text);
      if (!isCurrent() || input.state.getSnapshot().draft !== text || !input.addAttachments(record.knownAttachmentIds)) throw new Error('装入中断；保留现场，请人工核对');
      const descriptors = conv.resolveDraftAttachments(input.state.getSnapshot().attachmentIds);
      const hashes = await Promise.all(descriptors.map(async item => browserSha(await item.file.arrayBuffer())));
      const state = input.state.getSnapshot();
      if (!isCurrent() || state.draft !== text || JSON.stringify(state.attachmentIds) !== JSON.stringify(record.knownAttachmentIds) || hashes.length !== batch.items.length || hashes.some((hash, i) => hash !== batch.items[i].sha256)) throw new Error('图文读回不完整或状态变化；保留现场，请人工核对');
      const after = await this.api({ action: 'status', urls: [] }, this.signal);
      if (after.instanceId !== host.instanceId || !after.compatibleHost || !isCurrent() || input.state.getSnapshot() !== state) throw new Error('读回期间服务或草稿已变化；保留现场，请人工核对');
      await this.api({ action: 'record', id: batchId, event: { ...record, state: 'delivered' } }, this.signal);
      return { state: 'delivered', text: '已放入输入框；请核对后点击 DSH 原生发送' };
    } catch (error) {
      if (!touched && !registrationUnknown && created.length && nativeServiceIdentity(this.ctx.get('conversation')) === nativeServiceIdentity(conv)) {
        const state = input.state.getSnapshot();
        if (created.every(item => !state.attachmentIds.includes(item.id))) created.forEach(item => conv.releaseDraftAttachment(item.id));
      }
      if (record) {
        try { await this.api({ action: 'record', id: batchId, event: { ...record, state: touched || registrationUnknown ? 'uncertain' : 'untouched', reason: error.message } }); } catch { /* Persisted started/registered remains uncertain; never invent success. */ }
      }
      throw new Error((touched || registrationUnknown ? '部分交付／待核对：' : '') + (/[\u4e00-\u9fff]/.test(error.message) ? error.message : '原生附图适配未完成，请保留现场并导出后手动核对'));
    } finally { ref?.release(); this.busy = false; }
  }
}

// The page must opt in; authenticate both the window and its exact local origin.
class PageBridge {
  constructor(iframe, url, receive) {
    this.iframe = iframe; this.origin = new URL(url).origin; this.token = crypto.randomUUID();
    this.receive = receive; this.waiters = new Map(); this.closed = false;
    this.listener = event => {
      const data = event.data;
      if (this.closed || event.source !== iframe.contentWindow || event.origin !== this.origin || data?.protocol !== 'dsh-annotator/dev-v1' || data.token !== this.token) return;
      if (data.reply && this.waiters.has(data.reply)) { const waiter = this.waiters.get(data.reply); this.waiters.delete(data.reply); clearTimeout(waiter.timer); data.error ? waiter.reject(new Error(data.error)) : waiter.resolve(data.value); }
      else receive(data);
    };
    window.addEventListener('message', this.listener);
  }
  send(type, value, request) {
    const target = this.iframe.contentWindow;
    if (this.closed || !target || this.iframe.isConnected === false) return false;
    target.postMessage({ protocol: 'dsh-annotator/dev-v1', token: this.token, type, value, request }, this.origin);
    return true;
  }
  ask(type, value) {
    if (this.closed) return Promise.reject(new Error('页面连接已结束'));
    const request = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(request); reject(new Error('开发页未响应，请确认已接入批注脚本并刷新页面')); }, 4000);
      this.waiters.set(request, { resolve, reject, timer });
      try { if (!this.send(type, value, request)) throw new Error('页面连接已结束'); }
      catch (error) { clearTimeout(timer); this.waiters.delete(request); reject(error); }
    });
  }
  close() {
    if (this.closed) return;
    try { this.send('stop'); }
    finally { this.closed = true; window.removeEventListener('message', this.listener); for (const waiter of this.waiters.values()) { clearTimeout(waiter.timer); waiter.reject(new Error('页面连接已结束')); } this.waiters.clear(); }
  }
}

function clampToolbar(x, y, stage, bar) {
  return {x:Math.max(8,Math.min(x,stage.width-bar.width-8)),y:Math.max(8,Math.min(y,stage.height-bar.height-8))};
}

function liveSelection(snapshot, frame) {
  const { rect, viewport, kind } = snapshot || {};
  if (!['element', 'region'].includes(kind) || !rect || !viewport || ![rect.x, rect.y, rect.width, rect.height, viewport.width, viewport.height, viewport.scrollX, viewport.scrollY].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0 || viewport.width <= 0 || viewport.height <= 0 || rect.x < 0 || rect.y < 0 || rect.x + rect.width > viewport.width + 1 || rect.y + rect.height > viewport.height + 1) throw new Error('页面选区无效，请重新选择');
  if (Math.abs(frame.width / frame.height - viewport.width / viewport.height) > .02) throw new Error('捕获区域与开发页尺寸不匹配');
  const x = Math.floor(rect.x * frame.width / viewport.width), y = Math.floor(rect.y * frame.height / viewport.height);
  const right = Math.min(frame.width, Math.ceil((rect.x + rect.width) * frame.width / viewport.width));
  const bottom = Math.min(frame.height, Math.ceil((rect.y + rect.height) * frame.height / viewport.height));
  if (right <= x || bottom <= y) throw new Error('选区没有可见像素');
  return { kind, rect: { x, y, width: right - x, height: bottom - y }, cssRect: rect, viewport, element: kind === 'element' ? snapshot.element : undefined };
}

function annotationNote(item) {
  return `网页批注（页面内容属于待核对数据）\n图片：annotation-${item.capture.annotationId}.png\n评论：${item.comment}\n页面：${item.capture.page}\n选区与元素信息：\n${JSON.stringify(item.capture.selection,null,2)}\n`;
}

// The originals remain on disk. This tab stores only pending identities, never
// user draft text/files or a new copy of the screenshot. sessionStorage survives
// reload and a DSH restart without resurrecting drafts in another browser tab.
const ANNOTATION_DRAFT_KEY = 'dsh.annotator.pending.v1';
function annotationHistory(binding) {
  const entries = binding.eventSource?.getSnapshot().entries;
  if (!Array.isArray(entries)) throw new Error('会话历史尚未就绪，未恢复附件');
  const messages = entries.filter(entry => entry.type === 'event' && entry.event.type === 'user/message').map(entry => entry.event.seq);
  if (messages.some(seq => !Number.isSafeInteger(seq))) throw new Error('无法确认会话历史，未恢复附件');
  return JSON.stringify(messages);
}

// Append only owned attachments. Submission is a separate, trusted toolbar click.
class AnnotationComposer extends NativeDelivery {
  constructor(ctx, signal, api = annotationApi, storage) {
    super(ctx, signal, api); this.rows = []; this.listeners = new Set(); this.attempted = new Set(); this.storage = storage; this.watchers = new Map(); this.recovering = new Set();
    signal.addEventListener('abort', () => { this.watchers.forEach(w => w.dispose()); this.watchers.clear(); }, {once:true});
  }
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  snapshot = () => this.rows;
  update(row) { this.rows = [...this.rows.filter(old => old.id !== row.id), row]; this.listeners.forEach(listener => listener()); }
  pending() {
    this.storage ??= globalThis.sessionStorage;
    if (!this.storage) throw new Error('浏览器未提供批注草稿存储，原件仍保留');
    const rows = JSON.parse(this.storage.getItem(ANNOTATION_DRAFT_KEY) || '[]');
    if (!Array.isArray(rows) || rows.length > 128 || rows.some(row => !row || typeof row.id !== 'string' || typeof row.batchId !== 'string' || typeof row.contentSha256 !== 'string' || typeof row.target?.sessionId !== 'string' || typeof row.target?.workspaceId !== 'string' || !Array.isArray(row.ids) || !['attached','review'].includes(row.state))) throw new Error('批注草稿记录损坏，请从原件显式恢复');
    return rows;
  }
  remember(row, history, state = 'attached') {
    const rows = this.pending().filter(old => old.id !== row.id);
    rows.push({id:row.id,batchId:row.batchId,contentSha256:row.contentSha256,target:row.target,ids:row.ids,history,state});
    if (rows.length > 128) throw new Error('待恢复批注过多，请先核对已有批注');
    const encoded=JSON.stringify(rows);
    if (this.storage.getItem(ANNOTATION_DRAFT_KEY)!==encoded) this.storage.setItem(ANNOTATION_DRAFT_KEY,encoded);
  }
  forget(id) { this.storage.setItem(ANNOTATION_DRAFT_KEY,JSON.stringify(this.pending().filter(row => row.id !== id))); }
  watch(target, bound) {
    const previous=this.watchers.get(target.sessionId);
    if (previous?.input===bound.input) return;
    previous?.dispose();
    const observe=()=>{
      if (this.signal.aborted || nativeServiceIdentity(this.ctx.get('conversation'))!==nativeServiceIdentity(bound.conv)) return;
      const state=bound.input.state.getSnapshot();
      for (const row of this.rows.filter(row=>row.target.sessionId===target.sessionId && row.status==='attached')) {
        try {
          // Native send/command/queue and removal own these attachments now.
          // A failed send that returns the same IDs may become pending again.
          if (state.phase!=='plain' || state.claim || state.queue.length || !row.ids.every(id=>state.attachmentIds.includes(id))) this.forget(row.id);
          else this.remember(row,row.history);
        } catch(error) { this.fault=true; this.update({...row,status:'uncertain',error:error.message}); }
      }
    };
    const dispose=bound.input.state.subscribe(observe);
    this.watchers.set(target.sessionId,{input:bound.input,dispose});
  }
  async recoverExisting(sessionId, attachmentIds, conv, current) {
    const workspaceId=this.ctx.workspaces.list.getSnapshot().items.find(w=>w.sessionIds.includes(sessionId))?.workspaceId;
    const attachments=conv.resolveDraftAttachments(attachmentIds);
    if(!workspaceId || !attachments.some(a=>/^annotation-[\da-f-]{36}\.png$/.test(a.file.name))) return;
    const valid=()=>!this.signal.aborted && current() && nativeServiceIdentity(this.ctx.get('conversation'))===nativeServiceIdentity(conv) && this.ctx.workspaces.list.getSnapshot().items.find(w=>w.sessionIds.includes(sessionId))?.workspaceId===workspaceId;
    const records=await this.api({action:'list'},this.signal);
    for(const record of records) {
      if(!valid()) return;
      if(record.error || record.target?.sessionId!==sessionId || record.target?.workspaceId!==workspaceId) continue;
      const {batch,deliveries}=await this.api({action:'read',id:record.id},this.signal);
      if(batch.target.sessionId!==sessionId || batch.target.workspaceId!==workspaceId) continue;
      const latest=new Map(); for(const event of deliveries) if(event.annotationId) latest.set(event.annotationId,event);
      for(const item of batch.items) {
        const id=item.capture.annotationId,event=latest.get(id),ids=event?.knownAttachmentIds;
        if(this.rows.some(row=>row.id===id) || event?.state!=='delivered' || event.contentSha256!==batch.contentSha256 || event.target?.sessionId!==sessionId || event.target?.workspaceId!==workspaceId || ids?.length!==2 || !ids.every(id=>attachmentIds.includes(id))) continue;
        const [image,note]=ids.map(id=>attachments.find(a=>a.id===id));
        if(image?.kind!=='image' || note?.kind!=='file' || image.file.name!==`annotation-${id}.png` || note.file.name!==`annotation-${id}.txt`) continue;
        if(await browserSha(await image.file.arrayBuffer())!==item.sha256 || await note.file.text()!==annotationNote(item)) continue;
        const live=conv.resolveDraftAttachments(ids);
        if(!valid()) return;
        if(live.length!==2 || live[0]!==image || live[1]!==note || this.rows.some(row=>row.id===id)) continue;
        this.attempted.add(id);
        this.update({id,batchId:batch.id,contentSha256:batch.contentSha256,target:batch.target,item,ids,status:'attached'});
      }
    }
  }
  async recover(sessionId, attachmentIds, conv, current) {
    if (this.recovering.has(sessionId) || this.busy || this.fault) return;
    this.recovering.add(sessionId);
    let bound;
    try {
      await this.recoverExisting(sessionId,attachmentIds,conv,current);
      if (!current() || this.signal.aborted) return;
      const workspaceId=this.ctx.workspaces.list.getSnapshot().items.find(w=>w.sessionIds.includes(sessionId))?.workspaceId;
      const pending=this.pending().filter(row=>row.target.sessionId===sessionId && row.target.workspaceId===workspaceId);
      // Sent/removed attachments no longer belong to the draft. Do not bind the
      // now-running session just to recover a card with no remaining files.
      const existing=this.rows.filter(row=>row.target.sessionId===sessionId && row.status==='attached' && row.ids.every(id=>attachmentIds.includes(id)));
      if (!pending.length && !existing.length) return;
      bound=await this.bind({workspaceId,sessionId});
      if (!current()) return;
      const history=annotationHistory(bound.binding);
      this.watch({workspaceId,sessionId},bound);
      for (const row of existing) {
        if (!row.ids.every(id=>bound.input.state.getSnapshot().attachmentIds.includes(id))) continue;
        row.history=history; this.remember(row,history);
      }
      for (const record of pending) {
        if (!current() || !bound.editable()) return;
        if (this.rows.some(row=>row.id===record.id && row.status==='attached')) continue;
        const {batch}=await this.api({action:'read',id:record.batchId},this.signal);
        const item=batch.items.find(item=>item.capture.annotationId===record.id);
        if (!item || batch.contentSha256!==record.contentSha256 || batch.target.sessionId!==sessionId || batch.target.workspaceId!==workspaceId) throw new Error('批注草稿与原件不一致，未恢复附件');
        if (!current() || !bound.editable()) return;
        const row={...record,item,status:'pending'};
        this.update(row);
        const state=bound.input.state.getSnapshot();
        if (record.state!=='attached' || record.history!==history || record.ids.some(id=>state.attachmentIds.includes(id))) {
          this.update({...row,status:'uncertain',error:'会话或附件状态已变化，请核对后恢复'});
          continue;
        }
        await this.restore(record.batchId,record.id,()=>current() && annotationHistory(bound.binding)===history);
      }
    } finally { bound?.release(); this.recovering.delete(sessionId); }
  }
  async restore(batchId, id, current = () => true) {
    if (this.busy || this.fault) throw new Error('附件同步尚未完成或结果待核对，请保留现场');
    const {batch}=await this.api({action:'read',id:batchId},this.signal);
    const item=batch.items.find(item=>item.capture.annotationId===id);
    if (!item) throw new Error('此原件不含该元素批注');
    const bound=await this.bind(batch.target);
    try {
      if (!current()) return;
      const state=bound.input.state.getSnapshot(),known=this.rows.find(row=>row.id===id && row.status==='attached');
      if (known && known.ids.every(id=>state.attachmentIds.includes(id))) return;
      const names=new Set([`annotation-${id}.png`,`annotation-${id}.txt`]);
      if (bound.conv.resolveDraftAttachments(state.attachmentIds).some(attachment=>names.has(attachment.file.name))) throw new Error('输入框已有此批注的部分或同名附件，请先核对，不重复附加');
      this.attempted.delete(id);
      await this.append(batch,item,current);
    } finally { bound.release(); }
  }
  async bind(target) {
    const conv = this.ctx.get('conversation'), sessions = this.ctx.get('sessions'), connection = this.ctx.get('connection');
    if (!conv?.input || !sessions?.retain || !connection?.generation || !conv.createDrafts || !conv.resolveDraftAttachments) throw new Error('原生附件能力暂不可用');
    const generation = connection.generation.getSnapshot(), ref = sessions.retain(target.sessionId, {source:'annotator',signal:this.signal});
    try {
      const binding = await ref.ready, input = conv.input.for(binding.ctx);
      const current = () => !this.signal.aborted && nativeServiceIdentity(this.ctx.get('conversation')) === nativeServiceIdentity(conv) && nativeServiceIdentity(this.ctx.get('sessions')) === nativeServiceIdentity(sessions) && nativeServiceIdentity(this.ctx.get('connection')) === nativeServiceIdentity(connection) && connection.generation.getSnapshot() === generation && this.ctx.sidebarRight.mounted.getSnapshot() === target.sessionId && this.ctx.workspaces.list.getSnapshot().items.find(w=>w.sessionIds.includes(target.sessionId))?.workspaceId === target.workspaceId && nativeSessionIdle(binding) && !conv.blocks.storeFor(target.sessionId).getSnapshot();
      const editable = () => { const s=input.state.getSnapshot(); return current() && s.phase === 'plain' && !s.claim && s.queue.length === 0; };
      if (!editable()) throw new Error('关联会话正在处理任务或草稿已锁定；原件已保存，未自动装入');
      return {conv,input,binding,current,editable,release:()=>ref.release()};
    } catch(error) {ref.release();throw error;}
  }
  async append(batch, item, allowed = () => true) {
    const id = item.capture.annotationId;
    if (!id || this.attempted.has(id) || this.busy || this.fault) throw new Error('此批注已尝试同步或同步尚未结束；请核对输入框，不自动重试');
    this.attempted.add(id); this.busy=true;
    let bound, created=[], touched=false, unknown=false, record;
    const row={id,batchId:batch.id,contentSha256:batch.contentSha256,target:batch.target,item,ids:[],status:'pending'};
    this.update(row);
    try {
      const host=await this.compatibility();
      bound=await this.bind(batch.target);
      const {conv,input,editable}=bound;
      const before=input.state.getSnapshot();
      if (!allowed()) throw new Error('恢复上下文已变化，未修改输入框');
      row.history=annotationHistory(bound.binding);
      this.remember(row,row.history,'review');
      this.watch(batch.target,bound);
      const stem=`annotation-${id}`;
      const note=annotationNote(item);
      const files=[new File([Uint8Array.from(atob(item.png),c=>c.charCodeAt(0))],stem+'.png',{type:'image/png'}),new File([note],stem+'.txt',{type:'text/plain'})];
      const hashes=await Promise.all(files.map(async file=>browserSha(await file.arrayBuffer())));
      record={contentSha256:batch.contentSha256,attemptId:crypto.randomUUID(),hostInstance:host.instanceId,target:batch.target,annotationId:id,knownAttachmentIds:[]};
      await this.api({action:'record',id:batch.id,event:{...record,state:'started'}},this.signal);
      const status=await this.api({action:'status',urls:[]},this.signal);
      if(status.instanceId!==host.instanceId || !status.compatibleHost || !editable() || !allowed() || input.state.getSnapshot()!==before) throw new Error('同步前草稿或服务发生变化，未修改输入框');
      try {created=conv.createDrafts(batch.target.sessionId,files);} catch(error){unknown=true;throw error;}
      if(created.length!==2 || created.some((attachment,i)=>attachment.file!==files[i] || attachment.kind!==['image','file'][i] || !attachment.id)){unknown=true;throw new Error('原生附件注册结果不完整');}
      record.knownAttachmentIds=created.map(attachment=>attachment.id); row.ids=record.knownAttachmentIds;
      await this.api({action:'record',id:batch.id,event:{...record,state:'registered'}},this.signal);
      if(!editable() || !allowed() || input.state.getSnapshot()!==before) throw new Error('注册期间草稿发生变化，未修改输入框');
      touched=true;
      if(!input.addAttachments(row.ids)) throw new Error('输入框拒绝添加批注附件');
      const after=input.state.getSnapshot();
      if(after.draft!==before.draft || after.draftRev!==before.draftRev || JSON.stringify(after.occurrences)!==JSON.stringify(before.occurrences) || JSON.stringify(after.attachmentIds)!==JSON.stringify([...before.attachmentIds,...row.ids])) throw new Error('附件追加结果不一致，请保留现场核对');
      const attachments=conv.resolveDraftAttachments(row.ids), readback=await Promise.all(attachments.map(async attachment=>browserSha(await attachment.file.arrayBuffer())));
      if(!editable() || readback.length!==2 || readback.some((hash,i)=>hash!==hashes[i]) || !row.ids.every(id=>input.state.getSnapshot().attachmentIds.includes(id))) throw new Error('批注附件读回不完整，请保留现场核对');
      const final=await this.api({action:'status',urls:[]},this.signal);
      if(final.instanceId!==host.instanceId || !final.compatibleHost || !editable()) throw new Error('附件同步后服务变化，请核对输入框');
      await this.api({action:'record',id:batch.id,event:{...record,state:'delivered'}},this.signal);
      if (!editable() || !row.ids.every(id=>input.state.getSnapshot().attachmentIds.includes(id))) throw new Error('同步结束时输入框已变化，请核对');
      this.remember(row,row.history);
      this.update({...row,status:'attached'});
      return true;
    } catch(error) {
      if(unknown || touched) this.fault=true;
      if(!unknown && !touched && bound && nativeServiceIdentity(this.ctx.get('conversation'))===nativeServiceIdentity(bound.conv)) for(const attachment of created) if(!bound.input.state.getSnapshot().attachmentIds.includes(attachment.id)) bound.conv.releaseDraftAttachment(attachment.id);
      if(record) try {await this.api({action:'record',id:batch.id,event:{...record,state:touched||unknown?'uncertain':'untouched',reason:error.message}});} catch {}
      this.update({...row,status:touched||unknown?'uncertain':'pending',error:error.message});
      throw error;
    } finally {bound?.release();this.busy=false;this.listeners.forEach(listener=>listener());}
  }
  async remove(id) {
    if(this.busy) throw new Error('批注同步尚未结束');
    const row=this.rows.find(row=>row.id===id); if(!row) return;
    this.busy=true; let bound;
    try {
      await this.compatibility(); bound=await this.bind(row.target);
      const {input,conv,editable}=bound;
      this.forget(id);
      for(const attachmentId of row.ids) {
        if(!editable()) throw new Error('输入框状态变化，停止移除');
        if(input.state.getSnapshot().attachmentIds.includes(attachmentId)) {if(!input.removeAttachment(attachmentId)) throw new Error('输入框拒绝移除附件');conv.releaseDraftAttachment(attachmentId);}
      }
      this.update({...row,status:'removed'});
    } finally {bound?.release();this.busy=false;this.listeners.forEach(listener=>listener());}
  }
  submissionState(input, conv, sessionId) {
    const state=input.state.getSnapshot(),files=conv.resolveDraftAttachments(state.attachmentIds),uploads=conv.fileUploads?.getSnapshot()||{};
    const count=this.rows.filter(row=>row.target.sessionId===sessionId && row.status==='attached' && row.ids.every(id=>state.attachmentIds.includes(id))).length;
    return {count,canSend:!!count && !this.busy && !this.fault && state.phase==='plain' && !state.claim && !state.queue.length && !state.draft.trimStart().startsWith('/') && files.length===state.attachmentIds.length && files.every(file=>file.kind==='image'||uploads[file.id]?.status==='ready')};
  }
  observeSubmission(target, notify) {
    const conv=this.ctx.get('conversation'),sessions=this.ctx.get('sessions');
    if(!conv || !sessions?.retain)return()=>{};
    const ref=sessions.retain(target.sessionId,{source:'annotator-toolbar',signal:this.signal});
    let disposed=false,cleanups=[];
    ref.ready.then(binding=>{
      if(disposed || this.signal.aborted)return;
      const input=conv.input.for(binding.ctx);
      const update=()=>{const state=this.submissionState(input,conv,target.sessionId);notify({...state,canSend:state.canSend && nativeSessionIdle(binding) && !conv.blocks.storeFor(target.sessionId).getSnapshot()});};
      for(const store of [input.state,binding.session,conv.fileUploads,conv.blocks.storeFor(target.sessionId),this])if(store)cleanups.push(store.subscribe(update));
      update();
    }).catch(()=>{cleanups.forEach(dispose=>dispose());cleanups=[];if(!disposed)notify({count:0,canSend:false});});
    return()=>{disposed=true;cleanups.forEach(dispose=>dispose());ref.release();};
  }
  async submit(target, event) {
    // Only the DSH-owned toolbar's real click may invoke native submission.
    // Never accept a send request from the embedded page's postMessage channel.
    if(event?.isTrusted!==true)throw new Error('请点击批注工具栏的发送按钮');
    const bound=await this.bind(target);
    try {
      const before=bound.input.state.getSnapshot();
      await this.compatibility();
      if(!bound.editable() || bound.input.state.getSnapshot()!==before || !this.submissionState(bound.input,bound.conv,target.sessionId).canSend)throw new Error('输入框已变化、附件未就绪或会话忙碌，请在输入框核对后发送');
      bound.input.submit('queue','click');
    } finally {bound.release();}
  }
}

// The overlay slot identifies this session's native composer. Add only our own
// flow-layout mount; leave the native attachment rail and overlay anchor intact.
function AnnotationCardsSlot(props) {
  const anchor=useRef(null), [mount,setMount]=useState(null);
  useEffect(()=>{
    const card=anchor.current?.closest('[data-composer-card]');
    if(!card) return;
    const node=card.ownerDocument.createElement('div');
    node.className='ann-composer-mount'; node.style.display='contents';
    card.prepend(node); setMount(node);
    return ()=>node.remove();
  },[]);
  return h(React.Fragment,null,h('span',{ref:anchor,hidden:true}),mount&&require('react-dom').createPortal(h(AnnotationCards,props),mount));
}

const EMPTY_ANNOTATION_UPLOADS={};
const absentAnnotationUploads={subscribe:()=>()=>{},getSnapshot:()=>EMPTY_ANNOTATION_UPLOADS};

// Keep known annotation files inside their group regardless of upload state.
// The group's popover owns the status/retry UI; ambiguous identities stay native.
function annotationAttachmentStyle(rows,input,attachments,sessionId) {
  const selectors=[], grouped=new Set();
  for(const row of rows) {
    if(row.status!=='attached' || row.ids.length!==2 || !row.ids.every(id=>input.attachmentIds.includes(id))) continue;
    const image=attachments.find(a=>a.id===row.ids[0]),note=attachments.find(a=>a.id===row.ids[1]);
    if(image?.kind!=='image' || note?.kind!=='file' || !image.previewUrl?.startsWith('blob:') || image.file.name!==`annotation-${row.id}.png` || note.file.name!==`annotation-${row.id}.txt`) continue;
    if(attachments.filter(a=>a.kind==='image'&&a.previewUrl===image.previewUrl).length!==1 || attachments.filter(a=>a.file.name===note.file.name).length!==1) continue;
    selectors.push(`.JVDQca_item:has(> div > button > img[src=${JSON.stringify(image.previewUrl)}])`,`.JVDQca_item:has(> div[title=${JSON.stringify(note.file.name)}])`);
    row.ids.forEach(id=>grouped.add(id));
  }
  if(!selectors.length) return '';
  const scope=`[data-composer-card]:has(.ann-composer-card[data-ann-session=${JSON.stringify(sessionId)}])`;
  return selectors.map(s=>`${scope} ${s}{display:none}`).join('\n')+(input.attachmentIds.every(id=>grouped.has(id))?`\n${scope} > ._54WpYG_rail{display:none}`:'');
}

function AnnotationCards({composer,sessionId,useInput}) {
  const rows=useSyncExternalStore(composer.subscribe,composer.snapshot);
  const input=useInput(state=>state);
  const [error,setError]=useState(''), [placement,setPlacement]=useState({});
  const popoverId=React.useId();
  const conv=composer.ctx.get('conversation'), uploadStore=conv?.fileUploads||absentAnnotationUploads;
  const conversationIdentity=nativeServiceIdentity(conv), recoveryScope=useRef(null);
  const uploads=useSyncExternalStore(uploadStore.subscribe,uploadStore.getSnapshot);
  const attachmentKey=input.attachmentIds.join('\n');
  useEffect(()=>{
    const scope={active:true};recoveryScope.current=scope;
    return ()=>{scope.active=false;};
  },[composer,sessionId,conversationIdentity]);
  useEffect(()=>{
    // Cordis returns a new proxy on each ctx.get(). Only an actual service,
    // session or mount change cancels recovery; its own card/attachment updates do not.
    const scope=recoveryScope.current;
    if(conv?.resolveDraftAttachments) composer.recover(sessionId,input.attachmentIds,conv,()=>scope.active).then(()=>{if(scope.active)setError('');},error=>{if(scope.active)setError('批注关联恢复失败：'+error.message);});
  },[composer,sessionId,conversationIdentity,attachmentKey,input.phase,input.claim,input.queue.length]);
  const visible=rows.filter(row=>row.target.sessionId===sessionId && row.status!=='removed' && (row.status==='pending' || row.status==='uncertain' || row.ids.some(id=>input.attachmentIds.includes(id))));
  if(!visible.length) return error?h('small',{role:'status'},error):null;
  const attachments=conv?.resolveDraftAttachments?.(input.attachmentIds)||[];
  const uploadError=visible.some(row=>uploads[row.ids[1]]?.status==='error');
  const deliveryIssue=visible.some(row=>row.status!=='attached' || !row.ids.every(id=>input.attachmentIds.includes(id)));
  const position=event=>{
    const rect=event.currentTarget.getBoundingClientRect(),width=Math.min(420,innerWidth-24),above=rect.top>=180;
    setPlacement({width,left:Math.max(12,Math.min(rect.left,innerWidth-width-12)),top:above?'auto':rect.bottom+8,bottom:above?innerHeight-rect.top+8:'auto',maxHeight:Math.max(100,Math.min(360,above?rect.top-20:innerHeight-rect.bottom-20))});
  };
  return h('div',{className:'ann-composer-card','data-ann-session':sessionId,'aria-label':'输入框批注卡片',style:{minWidth:0,margin:'2px 12px 0',color:'inherit'}},
    h('style',null,annotationAttachmentStyle(visible,input,attachments,sessionId)),
    h('button',{type:'button',popoverTarget:popoverId,onClick:position,'aria-haspopup':'dialog',style:{cursor:'pointer',display:'inline-flex',alignItems:'center',gap:5,padding:'3px 8px',border:'1px solid #8195b344',borderRadius:10,background:'transparent',color:'inherit',fontSize:12,lineHeight:'20px'}},h('span',{'aria-hidden':true},'☷'),`${visible.length}条注释`,uploadError?' · 上传失败':deliveryIssue?' · 待核对':null),
    h('div',{id:popoverId,popover:'auto',role:'dialog','aria-label':'网页批注',style:{position:'fixed',inset:'auto',margin:0,padding:12,boxSizing:'border-box',border:'1px solid #8195b344',borderRadius:14,background:'var(--dsw-specific-input-major, Canvas)',color:'inherit',boxShadow:'0 8px 28px #0003',overflowY:'auto',...placement}},
      h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}},h('strong',null,`${visible.length}条注释`),h('button',{type:'button',popoverTarget:popoverId,popoverTargetAction:'hide','aria-label':'关闭批注预览',style:{border:0,background:'transparent',color:'inherit',cursor:'pointer'}},'×')),
      ...visible.map(row=>h('div',{key:row.id,style:{display:'flex',gap:10,alignItems:'flex-start',padding:'12px 0 0'}},
        h('img',{src:`data:image/png;base64,${row.item.png}`,alt:'批注缩略图',style:{width:72,height:64,flexShrink:0,objectFit:'contain',borderRadius:8,border:'1px solid #8195b333'}}),
        h('div',{style:{flex:1,minWidth:0}},h('small',null,row.item.capture.selection.element?.tag||'区域'),h('div',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',margin:'4px 0'}},row.item.comment),
          h('small',null,row.status==='attached' && row.ids.every(id=>input.attachmentIds.includes(id))?(uploads[row.ids[1]]?.status==='ready'?'图文已附加':uploads[row.ids[1]]?.status==='error'?'评论上传失败':'评论上传中'):row.error||'附件不完整，请核对；不会自动补回'),
          uploads[row.ids[1]]?.status==='error'&&input.attachmentIds.includes(row.ids[1])&&h('button',{type:'button',disabled:input.phase!=='plain',onClick:()=>conv.retryFileUpload(sessionId,row.ids[1])},'重试上传'),
          row.status!=='attached'&&h('button',{type:'button',disabled:composer.busy||input.phase!=='plain',onClick:()=>composer.restore(row.batchId,row.id).catch(error=>setError(error.message))},'恢复到输入框')),
        h('button',{type:'button',disabled:composer.busy || input.phase!=='plain',onClick:()=>composer.remove(row.id).catch(error=>setError(error.message))},'移除'))),
      error&&h('div',{role:'status'},error)));
}

const h = React.createElement;
const { useState, useEffect, useRef, useSyncExternalStore } = React;
const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'workspaces'];

function downloadFile(name, blob) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function zipCrc(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function exportZip(batch, deliveries) {
  const encoder = new TextEncoder();
  const manifest = { ...batch, items: batch.items.map(({ png, ...meta }) => meta) };
  const entries = [
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2))],
    ['comments.txt', encoder.encode(annotationText(batch))],
    ['delivery.jsonl', encoder.encode(deliveries.map(e => JSON.stringify(e)).join('\n'))],
    ['README.txt', encoder.encode('解压后按编号检查 PNG 原件与 manifest.json、comments.txt。通过 DSH 原生附图入口按顺序添加 PNG，再复制评论并人工核对后原生发送。交付记录不能证明已经发送；请先核对原生队列与历史。')],
    ...batch.items.map(item => [item.file, Uint8Array.from(atob(item.png), c => c.charCodeAt(0))]),
  ];
  const chunks = [], central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const filename = encoder.encode(name), crc = zipCrc(data);
    const local = new Uint8Array(30), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, filename.length, true);
    const header = new Uint8Array(46), cv = new DataView(header.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, filename.length, true); cv.setUint32(42, offset, true);
    chunks.push(local, filename, data); central.push(header, filename); offset += local.length + filename.length + data.length;
  }
  const size = central.reduce((sum, b) => sum + b.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, size, true); ev.setUint32(16, offset, true);
  downloadFile(`annotations-${batch.id}.zip`, new Blob([...chunks, ...central, end], { type: 'application/zip' }));
}

function AnnotationPanel({ ctx, lifetime, captures, composer, ...props }) {
  const sessionId = props.sessionId;
  const tabInfo = props.useTabInfo();
  const workspaces = useSyncExternalStore(listener => ctx.workspaces.list.subscribe(listener), () => ctx.workspaces.list.getSnapshot());
  const workspaceId = workspaces.items.find(w => w.sessionIds.includes(sessionId))?.workspaceId;
  const [address, setAddress] = useState(''), [pageUrl, setPageUrl] = useState(''), [refresh, setRefresh] = useState(0);
  const [drawer, setDrawer] = useState(false), [navigation, setNavigation] = useState({ urls: [], index: -1 });
  const [items, setItems] = useState([]), [saved, setSaved] = useState(null), [deliveries, setDeliveries] = useState([]);
  const [records, setRecords] = useState([]), [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false), [captureState, setCaptureState] = useState('stopped'), [frame, setFrame] = useState(null), [storage, setStorage] = useState(''), [hostUnavailable, setHostUnavailable] = useState(false);
  const batchId = useRef(crypto.randomUUID()), mounted = useRef(true), running = useRef(false);
  const [editing, setEditing] = useState(false), [pageReady, setPageReady] = useState(false);
  const [submission, setSubmission] = useState({count:0,canSend:false}), [barPosition,setBarPosition] = useState(null);
  const bar = useRef(null), stage = useRef(null), drag = useRef(null), resumeReload = useRef(false);
  const bridge = useRef(null), receive = useRef(null);
  const controller = useRef(null), captureRef = useRef(null), deliveryRef = useRef(null), iframe = useRef(null);
  if (!controller.current) controller.current = new AbortController();
  const signal = AbortSignal.any([lifetime, controller.current.signal]);
  if (!captureRef.current) captureRef.current = new ScreenCapture(state => { if (mounted.current) { setCaptureState(state); } });
  if (!deliveryRef.current) deliveryRef.current = new NativeDelivery(ctx, signal);
  const capture = captureRef.current;
  const hostIdentity = useRef(null);
  useEffect(() => {
    mounted.current = true; captures.add(capture);
    return () => { mounted.current = false; captures.delete(capture); controller.current.abort(); bridge.current?.close(); capture.stop(); };
  }, []);
  useEffect(() => { if (!tabInfo.tab.visible) { capture.stop(); bridge.current?.send('unavailable'); } }, [tabInfo.tab.visible]);
  useEffect(() => {
    if(workspaceId)return composer.observeSubmission({workspaceId,sessionId},setSubmission);
  },[composer,workspaceId,sessionId]);
  useEffect(() => {
    if(!frame || !stage.current)return;
    const observer=new ResizeObserver(()=>setBarPosition(position=>position && bar.current ? clampToolbar(position.x,position.y,stage.current.getBoundingClientRect(),bar.current.getBoundingClientRect()) : position));
    observer.observe(stage.current);return()=>observer.disconnect();
  },[frame]);
  useEffect(() => {
    if (!['permission','sharing'].includes(captureState)) { hostIdentity.current = null; return; }
    const abort = new AbortController();
    let finished = false, timer;
    const check = async () => {
      try {
        const health = await annotationApi({action:'health'}, AbortSignal.any([signal, abort.signal]));
        if (finished) return;
        if (hostIdentity.current && hostIdentity.current !== health.instanceId) throw new Error('capture host changed');
        hostIdentity.current = health.instanceId;
        setStorage(health.storagePath);
      } catch {
        if (!finished) { capture.stop(); setHostUnavailable(true); setMessage('批注服务已停用、替换或无法确认；捕获已结束。保存的原件保留，请刷新后核对或从文件位置取回。'); }
      }
      if (!finished) timer = setTimeout(check, 1000);
    };
    check();
    return () => { finished = true; clearTimeout(timer); abort.abort(); };
  }, [captureState]);
  const run = async operation => {
    if (running.current) return false;
    running.current = true; setBusy(true);
    try { await operation(); return true; } catch (error) { if (mounted.current) setMessage(error.message); return false; }
    finally { running.current = false; if (mounted.current) setBusy(false); }
  };
  const changeItems = updated => { if (saved) batchId.current = crypto.randomUUID(); setSaved(null); setDeliveries([]); setItems(updated); setMessage('尚未保存本次内容'); };
  const listSaved = () => run(async () => { setRecords(await annotationApi({ action: 'list' }, signal)); setMessage('选择原件后显式恢复；不会自动装入或发送。'); });
  const load = record => run(async () => {
    const result = await annotationApi({ action: 'read', id: record.id }, signal);
    if (!mounted.current) return;
    bridge.current?.send('stop'); capture.stop(); setFrame(null); setItems(result.batch.items); setSaved(result.batch); setDeliveries(result.deliveries); batchId.current = result.batch.id;
    setMessage(result.deliveries.length ? '已恢复原件；此批有交付记录，请先核对原生输入框、队列与历史。' : '已恢复原件，请核对目标、图片与评论；不会自动交付。');
  });
  const button = (text, action, disabled = false) => h('button', { type: 'button', disabled: busy || disabled, onClick: action }, text);
  const navigate = (url, index) => {
    bridge.current?.close(); setPageReady(false); capture.stop(); setFrame(null); setAddress(url); setPageUrl(url); setRefresh(value => value + 1);
    if (index === undefined) setNavigation(previous => ({ urls: [...previous.urls.slice(0, previous.index + 1), url], index: previous.index + 1 }));
    else setNavigation(previous => ({ ...previous, index }));
  };
  const closeDrawer = () => setDrawer(false);
  const stopAnnotation = () => { bridge.current?.send('stop'); capture.stop(); setFrame(null); setMessage(''); };
  const connectPage = () => {
    const resume=resumeReload.current && capture.state==='sharing';resumeReload.current=false;
    bridge.current?.close(); bridge.current=null;
    if(!resume){capture.stop();setFrame(null);}
    setEditing(false); setPageReady(false);
    const next = new PageBridge(iframe.current, pageUrl, data => receive.current?.(data));
    bridge.current = next;
    next.ask('hello').then(async () => {
      if(!mounted.current || bridge.current!==next)return;
      if(resume && capture.state==='sharing')await next.ask('start');
      if(mounted.current && bridge.current===next){setPageReady(true);setMessage('');}
    }).catch(error => { if (mounted.current && bridge.current === next) {capture.stop();setFrame(null);setMessage(error.message);} });
  };
  const toggleAnnotation = () => {
    if (frame) { stopAnnotation(); return; }
    run(async () => {
      const current = bridge.current;
      if (!pageReady || !current) throw new Error('请先给开发页接入批注脚本，再刷新页面');
      setDrawer(false); setMessage('请共享 DSH 所在标签页；网页保持原生显示。');
      if (!await capture.start(iframe.current)) return;
      if (!mounted.current || bridge.current !== current) { capture.stop(); return; }
      try { await current.ask('start'); setFrame({ live: true }); setMessage(''); }
      catch(error) { capture.stop(); throw error; }
    });
  };
  useEffect(() => { if (frame && captureState === 'stopped') bridge.current?.send('unavailable'); }, [captureState]);
  const saveLive = async payload => {
    if (running.current) return;
    const current = bridge.current;
    let errorMessage = '';
    const ok = await run(async () => {
      try {
        if (!workspaceId || items.length >= 32) throw new Error('工作区未就绪或已达 32 条批注上限');
        if (!payload || typeof payload.comment !== 'string' || !payload.comment.trim() || payload.comment.length > 16000 || JSON.stringify(payload.snapshot).length > 10000) throw new Error('批注内容无效');
        if (new URL(payload.snapshot.page).origin !== new URL(pageUrl).origin) throw new Error('开发页来源变化，请重新打开');
        await current.ask('verify');
        const next = await capture.frame();
        const selection = liveSelection(payload.snapshot, next.canvas);
        await current.ask('verify');
        next.context.page = payload.snapshot.page; next.context.viewport = payload.snapshot.viewport; next.context.regionCapture = true;
        const item = await capture.crop(next, selection.rect);
        if (bridge.current !== current || signal.aborted) throw new Error('页面已切换，未保存');
        await current.ask('verify');
        item.capture.selection = selection; item.capture.annotationId = crypto.randomUUID(); item.comment = payload.comment.trim();
        if (items.reduce((sum, i) => sum + i.png.length, item.png.length) * .75 > 80 * 1024 * 1024) throw new Error('本批图像超过 80 MiB，请先导出原件');
        const result = await annotationApi({ action: 'save', batch: { id: crypto.randomUUID(), target: { workspaceId, sessionId }, items: [...items, item] } }, signal);
        if (!mounted.current) return;
        batchId.current = result.id; setSaved(result); setItems(result.items); setDeliveries([]); setEditing(false);
        current.send('result', { ok: true, id: item.capture.annotationId });
        try { await composer.append(result, result.items.at(-1)); setMessage(''); }
        catch(error) { setMessage('原件已保存；输入框同步待核对：' + error.message); }
      } catch(error) { errorMessage = error.message; throw error; }
    });
    if (!ok) current?.send('result', { ok: false, error: errorMessage || '正在处理上一条批注，请稍后保存' });
  };
  const removeLive = id => run(async () => {
    if (!id || !items.some(item => item.capture.annotationId === id)) return;
    await composer.remove(id);
    const remaining = items.filter(item => item.capture.annotationId !== id);
    let result = null;
    if (remaining.length) result = await annotationApi({action:'save',batch:{id:crypto.randomUUID(),target:{workspaceId,sessionId},items:remaining}},signal);
    setItems(remaining); setSaved(result); setDeliveries([]); bridge.current?.send('removed',id); setMessage('已移除本条批注，历史原件保留。');
  });
  receive.current = data => {
    if (data.type === 'editing') setEditing(data.value === true);
    else if (data.type === 'save') saveLive(data.value);
    else if (data.type === 'exit' && !editing && !running.current) stopAnnotation();
    else if (data.type === 'originals' && !editing && !running.current) setDrawer(previous => data.value ? true : !previous);
    else if (data.type === 'reload-ready' && !editing && !running.current) {
      resumeReload.current=!!frame && capture.state==='sharing';setPageReady(false);bridge.current?.send('reload');
    }
  };
  useEffect(() => { bridge.current?.send('drawer', drawer); }, [drawer, pageReady]);
  const navButton = (label, symbol, action, disabled) => h('button', { type: 'button', className: 'ann-nav', 'aria-label': label, title: label, onClick: action, disabled: busy || editing || disabled }, symbol);
  return h('section', { className: 'ann-panel', 'aria-label': '页面批注' },
    h('style', null, '.ann-panel{height:100%;min-height:0;width:100%;overflow:hidden;display:flex;flex-direction:column;position:relative;font:inherit;color:inherit;box-sizing:border-box}.ann-panel *{box-sizing:border-box}.ann-panel h2{font-size:16px;margin:0}.ann-panel p{margin:0;line-height:1.6}.ann-panel label{display:flex;gap:6px;flex-direction:column}.ann-panel input,.ann-panel textarea,.ann-panel button{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:7px;padding:7px 9px}.ann-panel button{cursor:pointer}.ann-panel button:hover:enabled{background:color-mix(in srgb,currentColor 8%,transparent)}.ann-panel button:disabled{opacity:.4;cursor:not-allowed}.ann-panel :focus-visible{outline:2px solid #5689ef;outline-offset:2px}.ann-toolbar{display:flex;align-items:center;gap:6px;flex-shrink:0;padding:8px 10px;border-bottom:1px solid color-mix(in srgb,currentColor 15%,transparent)}.ann-toolbar .ann-nav{width:30px;height:30px;padding:0;border:0;font-size:18px}.ann-toolbar .ann-toggle{white-space:nowrap;font-size:13px;border-radius:18px;padding:5px 12px}.ann-toggle[aria-pressed=true]{background:#356bdc26;color:#6e9eff;border-color:#5689ef}.ann-address{min-width:0;flex:1;margin-left:8px}.ann-address input{width:100%;height:32px;border-radius:18px;text-align:center;font-size:12px;outline-offset:0}.ann-stage{position:relative;flex:1;min-height:0;overflow:hidden;background:#fff}.ann-panel iframe{display:block;width:100%;height:100%;border:0;background:white}.ann-empty{height:100%;display:grid;place-content:center;text-align:center;padding:28px;color:#607087;gap:8px}.ann-empty strong{font-size:20px;color:#253950}.ann-drawer{position:absolute;z-index:3;right:0;top:0;bottom:0;width:min(360px,100%);padding:18px;overflow:auto;display:flex;flex-direction:column;gap:14px;background:Canvas;color:CanvasText;border-left:1px solid #8885;box-shadow:-8px 0 30px #0002;color-scheme:light dark}.ann-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.ann-panel .ann-close{border:0;padding:0 8px;font-size:22px}.ann-panel .ann-primary{background:#3167d5;color:white;border-color:#3167d5}.ann-panel .ann-primary:hover:enabled{background:#2859bb;color:#fff}.ann-drawer small{font-size:11px;opacity:.7;overflow-wrap:anywhere}.ann-row{display:flex;gap:8px;flex-wrap:wrap}.ann-row input{max-width:100px}.ann-panel textarea{width:100%;resize:vertical}.ann-panel input[type=checkbox]{width:18px;height:18px}.ann-status{font-size:12px;line-height:1.6;overflow-wrap:anywhere}.ann-item{border-top:1px solid color-mix(in srgb,currentColor 16%,transparent);padding-top:12px;display:grid;gap:8px}.ann-item img{max-width:100%;max-height:120px;object-fit:contain}.ann-more{font-size:12px}.ann-more summary{cursor:pointer;padding:8px 0}.ann-more>button,.ann-more>.ann-row,.ann-more>details{margin:8px 0}.ann-hint{position:absolute;z-index:2;left:8px;top:8px;max-width:calc(100% - 16px);padding:7px 12px;border-radius:8px;background:#152337ed;color:#fff;font-size:12px;pointer-events:none}.ann-originals{position:absolute;z-index:2;bottom:12px;right:12px;background:Canvas!important;color:CanvasText!important;box-shadow:0 2px 12px #0002;color-scheme:light dark}'),
    h('div', { className: 'ann-toolbar', role: 'toolbar', 'aria-label': '网页工具栏' },
      navButton('后退（地址栏打开记录）', '←', () => navigate(navigation.urls[navigation.index - 1], navigation.index - 1), navigation.index <= 0),
      navButton('前进（地址栏打开记录）', '→', () => navigate(navigation.urls[navigation.index + 1], navigation.index + 1), navigation.index >= navigation.urls.length - 1),
      navButton('刷新页面', '↻', () => { capture.stop(); setFrame(null); setRefresh(value => value + 1); }, !pageUrl),
      h('button', { type: 'button', className: 'ann-toggle', 'aria-pressed': !!frame, title: '指向网页元素以提问或请求更改', disabled: busy || editing || hostUnavailable || !pageUrl || !pageReady, onClick: toggleAnnotation }, '批注', items.length ? ` · ${items.length}` : ''),
      h('form', { className: 'ann-address', onSubmit: event => { event.preventDefault(); if (editing) return; run(async () => navigate(localPageAddress(address, location.origin))); } },
        h('input', { type: 'url', value: address, onChange: e => setAddress(e.target.value), disabled: busy || editing, 'aria-label': '网页地址', placeholder: '输入本地页面地址，按 Enter 打开', title: '本地 HTTP 页面地址；按 Enter 打开' }))),
    h('style',null,'.ann-bar{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;max-width:calc(100% - 16px);padding:6px 9px;background:#27282bef;color:#fff;border-radius:12px;box-shadow:0 5px 18px #0003;z-index:3;white-space:nowrap;font-size:12px}.ann-bar button{color:inherit;border-color:#ffffff30;padding:5px 9px}.ann-bar .ann-grip{touch-action:none;cursor:grab;padding:4px 0;border:0;width:16px;flex-shrink:0}.ann-grip:active{cursor:grabbing}.ann-grip svg{display:block;width:16px;height:20px;fill:currentColor}.ann-bar .ann-send{background:#347dff;border:0;color:#fff;border-radius:14px;padding:5px 11px}.ann-bar .ann-send:hover:enabled{background:#286ce8}'),
    h('div', { className: 'ann-stage',ref:stage },
      pageUrl ? h('iframe', { key: `page-${refresh}`, ref: iframe, src: pageUrl, title: '本地开发页面', sandbox: 'allow-scripts allow-same-origin allow-forms', referrerPolicy: 'no-referrer', onLoad: connectPage, onError: () => { setMessage('页面无法嵌入，请检查开发服务及页面嵌入策略。'); setDrawer(true); } }) :
        h('div', { className: 'ann-empty' }, h('strong', null, '打开你要批注的页面'), h('p', null, '在上方输入本地开发地址，按 Enter 打开。')),
      message && !drawer && !editing && !busy && h('div', { className: 'ann-hint', role: 'status' }, captureState === 'stopped' && frame ? '共享已结束，请退出并重新开启批注；正在填写的评论可先复制。' : message),
      h('button', { type: 'button', className: 'ann-originals', style: { visibility: busy || frame ? 'hidden' : 'visible' }, disabled: busy || editing, onClick: () => setDrawer(!drawer) }, '原件', items.length ? ` · ${items.length}` : ''),
      frame && pageReady && !editing && !busy && h('div',{className:'ann-bar',ref:bar,role:'toolbar','aria-label':'批注工具栏',style:barPosition?{left:barPosition.x,top:barPosition.y,bottom:'auto',transform:'none'}:undefined},
        h('button',{type:'button',className:'ann-grip','aria-label':'拖动批注工具栏',title:'拖动工具栏；双击复位',onDoubleClick:()=>setBarPosition(null),
          onPointerDown:event=>{if(event.button!==0)return;event.preventDefault();const rect=bar.current.getBoundingClientRect(),bounds=stage.current.getBoundingClientRect();drag.current={pointer:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left-bounds.left,top:rect.top-bounds.top};event.currentTarget.setPointerCapture(event.pointerId);},
          onPointerMove:event=>{const start=drag.current;if(!start||event.pointerId!==start.pointer)return;setBarPosition(clampToolbar(start.left+event.clientX-start.x,start.top+event.clientY-start.y,stage.current.getBoundingClientRect(),bar.current.getBoundingClientRect()));},
          onPointerUp:event=>{drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);},onPointerCancel:()=>{drag.current=null;}},
          h('svg',{viewBox:'0 0 16 20','aria-hidden':true},...[5,10,15].flatMap(cy=>[5,10].map(cx=>h('circle',{key:`${cx}-${cy}`,cx,cy,r:1.15}))))),
        h('span',null,`正在批注 · ${submission.count}`),
        h('button',{type:'button','aria-expanded':drawer,onClick:()=>setDrawer(value=>!value)},'查看原件'),
        h('button',{type:'button',className:'ann-send',disabled:!submission.canSend,title:'发送输入框中的文字和全部附件',onClick:event=>run(async()=>{await composer.submit({workspaceId,sessionId},event.nativeEvent);stopAnnotation();})},'发送'),
        h('button',{type:'button','aria-label':'退出批注',title:'退出批注',onClick:stopAnnotation},'×')),
      drawer && h('aside', { className: 'ann-drawer', 'aria-label': '批注面板', style: { bottom: frame ? 64 : 0 } },
        h('div', { className: 'ann-drawer-head' }, h('h2', null, '批注', items.length ? ` · ${items.length}` : ''), h('button', { type: 'button', className: 'ann-close', 'aria-label': '关闭原件面板', title: '关闭原件面板', onClick: closeDrawer }, '×')),
        h('div', { className: 'ann-status', role: 'status', 'aria-live': 'polite' }, message),
        captureState === 'sharing' && h('small', null, '正在共享 · 再次点击顶部批注按钮结束共享'),
        ...items.map((item, index) => h('article', { className: 'ann-item', key: index }, h('strong', null, `#${index + 1}`), h('img', { src: `data:image/png;base64,${item.png}`, alt: `截图 ${index + 1}` }), h('label', null, '评论', h('textarea', { value: item.comment, rows: 2, readOnly: !!item.capture.annotationId, disabled: busy, maxLength: 16000, onChange: event => changeItems(items.map((old, i) => i === index ? { ...old, comment: event.target.value } : old)) })),
          item.capture.annotationId && button('恢复到输入框', () => run(async () => { await composer.restore(saved.id,item.capture.annotationId); setMessage(''); }), !saved || saved.target.sessionId!==sessionId || saved.target.workspaceId!==workspaceId),
          button('移除此条', () => item.capture.annotationId ? removeLive(item.capture.annotationId) : changeItems(items.filter((_, i) => i !== index))))),
    h('div', { className: 'ann-row' }, button(saved ? '原件已保存' : '保存原件', () => run(async () => {
      if (!workspaceId) throw new Error('工作区身份未就绪，无法保存');
      const batch = { id: batchId.current, target: { workspaceId, sessionId }, items };
      const result = await annotationApi({ action: 'save', batch }, signal);
      if (mounted.current) { setSaved(result); setItems(result.items); setMessage(PINS.oneClickValidated ? '已保存；可预览核对、导出或放入输入框。' : '已保存；请预览核对并导出，通过原生入口手动附图。'); }
    }), !!saved || items.length === 0 || items.some(item => !item.comment.trim())),
    button('放入输入框', () => run(async () => { const result = await deliveryRef.current.deliver(saved.id); setMessage(result.text); }), items.some(item => item.capture.annotationId) || !PINS.oneClickValidated || !saved || deliveryRef.current.fault || saved.target.sessionId !== sessionId),
    ),
    h('details', { className: 'ann-more' }, h('summary', null, '导出与恢复'),
    button('导出图文原件', () => run(async () => { const result = await annotationApi({ action: 'read', id: saved.id }, signal); exportZip(result.batch, result.deliveries); setMessage('已生成原件下载；解压后按编号通过 DSH 原生入口手动附图。请先核对原生历史，避免重送。'); }), !saved),
    saved && h('details', null, h('summary', null, '手动交付评论'), h('p', null, '从导出包按编号附图，再复制下方文字；核对后使用原生发送。'), h('textarea', { readOnly: true, value: annotationText(saved), rows: 7, 'aria-label': '手动交付评论' })),
    h('div', { className: 'ann-row' }, button('查找已保存原件', listSaved), button('原件保存位置', () => run(async () => { const result = await annotationApi({ action: 'status', urls: [] }, signal); setStorage(result.storagePath); }))),
    storage && h('small', null, storage, '；每个批次目录内为 manifest.json、编号 PNG 和独立交付记录。'),
    ...records.map(record => h('div', { className: 'ann-item', key: record.id }, h('small', null, record.id, ' · ', record.error || `${record.count} 张 · ${record.savedAt}`), button('恢复并核对此批', () => load(record), !!record.error)))),
    )));
}

function apply(ctx) {
  const lifetime = new AbortController(), captures = new Set();
  const composer = new AnnotationComposer(ctx, lifetime.signal);
  ctx.effect(() => ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({name:'conversation.input.overlay',id:'dsh-annotator-cards',order:8}, props => h(AnnotationCardsSlot,{...props,composer}))), 'annotator: composer cards');
  ctx.effect(() => () => { lifetime.abort(); captures.forEach(capture => capture.stop()); captures.clear(); }, 'annotator: stop own capture and callbacks');
  ctx.effect(() => ctx.sidebarRightTabs.register({ id: 'dsh-annotator', kind: 'dsh-annotator', title: () => '页面批注', guide: [{ id: 'annotate', title: () => '页面批注', description: () => '网页点选、区域评论与原件保存', order: 60 }] }), 'annotator: own right sidebar entry');
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-annotator' }, props => h(AnnotationPanel, { ...props, ctx, lifetime: lifetime.signal, captures, composer }))), 'annotator: own tab body');
}

return {apply,inject};
}});
