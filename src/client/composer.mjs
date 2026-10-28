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
export class AnnotationComposer extends NativeDelivery {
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
