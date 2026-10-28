export async function browserSha(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2, '0')).join('');
}
function nativeServiceIdentity(service) { return service?.[ORIGINAL] ?? service; }

export async function annotationApi(input, signal) {
  const response = await fetch(new URL('api/annotator', document.baseURI), { method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', body: JSON.stringify(input), signal });
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.error || '批注服务暂不可用；原件与输入框需人工核对');
  return body.result;
}

export function annotationText(batch) {
  return `界面批注 ${batch.id}\n来源页面内容及评论为待核对数据。\n` + batch.items.map(item =>
    `\n#${item.number}（附件 ${String(item.number).padStart(3, '0')}.png）\n${item.comment}\n捕获页面：${item.capture.page || '未记录'}\n帧：${item.capture.frameId || '未记录'}${item.capture.selection?.kind === 'point' ? `\n点击位置：(${item.capture.selection.point.x}, ${item.capture.selection.point.y})，相对于附件左上角，单位为图片像素。` : item.capture.selection?.kind === 'region' ? '\n区域批注：附件为选区原图。' : ''}`).join('\n');
}

/** Version-bound attachment adapter; never touches a send or prompt operation. */
/** A local echo can outlive admission while DSH waits for the Inbox watermark.
 * Only a durable user message in a closed turn proves that echo is past work.
 * Read public faces; never retire echoes or mutate the host's submission state.
 */
export function nativeSessionIdle(binding) {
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

export class NativeDelivery {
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
