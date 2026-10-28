import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {liveSelection,PageBridge,clampToolbar} from '../src/client/live.mjs';

test('live selection maps visible DOM bounds to actual pixels, including HiDPI and fractional edges',()=>{
  const snapshot={kind:'element',rect:{x:10.25,y:20.5,width:90.5,height:30.5},viewport:{width:400,height:300,scrollX:0,scrollY:100},element:{tag:'h1'}};
  const selection=liveSelection(snapshot,{width:800,height:600});
  assert.deepEqual(selection.rect,{x:20,y:41,width:182,height:61});assert.equal(selection.element.tag,'h1');
  assert.throws(()=>liveSelection({...snapshot,rect:{...snapshot.rect,x:-1}},{width:800,height:600}));
  assert.throws(()=>liveSelection(snapshot,{width:600,height:800}));
  assert.throws(()=>liveSelection({...snapshot,kind:'unknown'},{width:800,height:600}));
});

test('page bridge rejects wrong origin/window/token, correlates replies and cancels pending work on close',async()=>{
  let listener, removed=false, sent; const source={postMessage:data=>{sent=data;}};
  globalThis.window={addEventListener:(_,fn)=>listener=fn,removeEventListener:()=>removed=true};
  let received=0;const bridge=new PageBridge({contentWindow:source},'http://127.0.0.1:43123/',()=>received++);
  const request=bridge.ask('hello');const valid={source,origin:'http://127.0.0.1:43123',data:{protocol:'dsh-annotator/dev-v1',token:bridge.token,reply:sent.request,value:'ready'}};
  listener({...valid,origin:'http://evil.test'});listener({...valid,source:{}});listener({...valid,data:{...valid.data,token:'wrong'}});assert.equal(bridge.waiters.size,1);
  listener(valid);assert.equal(await request,'ready');
  listener({...valid,data:{...valid.data,reply:undefined,type:'save'}});assert.equal(received,1);
  const pending=bridge.ask('verify');bridge.close();await assert.rejects(pending,/连接已结束/);assert.ok(removed);delete globalThis.window;
});

test('replacing a detached iframe closes its bridge and pending requests without postMessage null errors',async()=>{
  const listeners=new Set();globalThis.window={addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
  const frame={contentWindow:{postMessage(){}},isConnected:true};const bridge=new PageBridge(frame,'http://127.0.0.1:43123/',()=>{});
  const waiting=bridge.ask('hello');frame.contentWindow=null;frame.isConnected=false;
  assert.doesNotThrow(()=>bridge.close());await assert.rejects(waiting,/连接已结束/);assert.equal(listeners.size,0);assert.equal(bridge.waiters.size,0);
  const detached=new PageBridge(frame,'http://127.0.0.1:43123/',()=>{});await assert.rejects(detached.ask('start'),/连接已结束/);assert.equal(detached.waiters.size,0);detached.close();delete globalThis.window;
});

test('dragged toolbar stays inside its viewport including smaller resized panels',()=>{
  assert.deepEqual(clampToolbar(-50,900,{width:600,height:500},{width:300,height:40}),{x:8,y:452});
  assert.deepEqual(clampToolbar(500,200,{width:400,height:300},{width:300,height:40}),{x:92,y:200});
});

const adapter=(await readFile(new URL('../src/client/adapter.mjs',import.meta.url),'utf8')).replace(/^export /gm,'');
const composer=(await readFile(new URL('../src/client/composer.mjs',import.meta.url),'utf8')).replace(/^export /gm,'');
const png=(await readFile(new URL('fixtures/001.png',import.meta.url))).toString('base64');
function harness(hook=()=>{}, storage) {
  const data=new Map(); storage ??= {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
  const listeners=new Set(); const notify=()=>listeners.forEach(fn=>fn());
  let state={phase:'plain',draft:'用户已有文字',draftRev:4,attachmentIds:['user-image','user-file'],occurrences:[{ref:'existing'}],claim:null,queue:[]};
  const registry=new Map(),released=[],events=[];let calls=0,running=false,generation=1;
  const input={state:{getSnapshot:()=>state,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}},addAttachments(ids){state={...state,attachmentIds:[...state.attachmentIds,...ids]};notify();return true;},removeAttachment(id){state={...state,attachmentIds:state.attachmentIds.filter(x=>x!==id)};notify();return true;},setDraft(){throw Error('must never write text');}};
  const conv={input:{for:()=>input},blocks:{storeFor:()=>({getSnapshot:()=>null})},createDrafts(s,files){calls++;const items=files.map((file,i)=>({id:crypto.randomUUID(),file,kind:i===0?'image':'file'}));items.forEach(item=>registry.set(item.id,item));return items;},resolveDraftAttachments:ids=>ids.map(id=>registry.get(id)).filter(Boolean),releaseDraftAttachment:id=>{released.push(id);registry.delete(id);}};
  let history=[];const binding={eventSource:{getSnapshot:()=>({entries:history})},ctx:{},session:{getSnapshot:()=>({openState:'open',running,pendingSubmissions:[]}),projections:{faceOf:()=>({getSnapshot:()=>({'next-turn':[],'next-step':[]})})}}};
  const services={conversation:conv,sessions:{retain:()=>({ready:Promise.resolve(binding),release(){}})},connection:{generation:{getSnapshot:()=>generation}}};
  const ctx={get:key=>services[key],sidebarRight:{mounted:{getSnapshot:()=> 'session'}},workspaces:{list:{getSnapshot:()=>({items:[{workspaceId:'workspace',sessionIds:['session']}]})}}};
  const api=async request=>{events.push(request);await hook(request,{set:fn=>{state=fn(state);},conv});return {instanceId:'host',compatibleHost:true};};
  const scope={crypto,File,Uint8Array,atob,JSON,ORIGINAL:Symbol(),PINS:{},AbortController};vm.runInNewContext(adapter+'\n'+composer+'\nglobalThis.Subject=AnnotationComposer;',scope);
  const lifetime=new AbortController();const subject=new scope.Subject(ctx,lifetime.signal,api,storage);subject.compatibility=async()=>({instanceId:'host'});
  const batch={id:'batch',target:{workspaceId:'workspace',sessionId:'session'},contentSha256:'hash'};
  const item={png,comment:'请修改标题',capture:{annotationId:'annotation-1',page:'http://127.0.0.1:43123/',selection:{kind:'element',element:{tag:'h1'}}}};
  return {subject,batch,item,input,registry,released,events,conv,storage,lifetime,original:scope.ORIGINAL,Subject:scope.Subject,ctx,api,setHistory:value=>history=value,setState:fn=>{state=fn(state);notify();},get calls(){return calls;},setRunning:value=>running=value,setGeneration:()=>generation++,state:()=>state};
}

test('auto sync appends real image and comment file, preserves text/references/attachments, and only removes owned ids',async()=>{
  const f=harness();const before=JSON.stringify(f.state());await f.subject.append(f.batch,f.item);
  const after=f.state();assert.equal(after.draft,'用户已有文字');assert.equal(after.draftRev,4);assert.deepEqual(after.attachmentIds.slice(0,2),['user-image','user-file']);assert.deepEqual(after.occurrences,[{ref:'existing'}]);assert.equal(after.attachmentIds.length,4);
  const files=[...f.registry.values()];assert.equal(files[0].kind,'image');assert.equal(files[1].kind,'file');assert.match(await files[1].file.text(),/请修改标题/);assert.match(await files[1].file.text(),/h1/);
  assert.equal(f.subject.rows[0].status,'attached');assert.equal(f.events.at(-1).event.state,'delivered');
  await assert.rejects(f.subject.append(f.batch,f.item),/已尝试/);assert.equal(f.calls,1);
  await f.subject.remove('annotation-1');assert.equal(JSON.stringify(f.state()),before);assert.equal(f.released.length,2);
});

test('second annotation appends once; existing attachments and first annotation are retained',async()=>{
  const f=harness();await f.subject.append(f.batch,f.item);const first=[...f.state().attachmentIds];await f.subject.append({...f.batch,id:'batch2'},{...f.item,capture:{...f.item.capture,annotationId:'annotation-2'}});assert.deepEqual(f.state().attachmentIds.slice(0,4),first);assert.equal(f.state().attachmentIds.length,6);assert.equal(f.subject.rows.length,2);
});

test('toolbar readiness updates after attachment sync completes and releases its subscriptions',async()=>{
  const f=harness();f.setState(state=>({...state,attachmentIds:[]}));
  const binding=await f.ctx.get('sessions').retain('session').ready;
  binding.session.subscribe=f.input.state.subscribe;
  f.conv.blocks.storeFor=()=>({getSnapshot:()=>null,subscribe:()=>()=>{}});
  f.conv.fileUploads={getSnapshot:()=>Object.fromEntries([...f.registry.values()].map(file=>[file.id,{status:'ready'}])),subscribe:()=>()=>{}};
  const states=[],stop=f.subject.observeSubmission(f.batch.target,state=>states.push(state));
  await Promise.resolve();assert.equal(states.at(-1).canSend,false);
  await f.subject.append(f.batch,f.item);assert.equal(states.at(-1).count,1);assert.equal(states.at(-1).canSend,true);
  await f.subject.remove(f.item.capture.annotationId);assert.equal(states.at(-1).count,0);assert.equal(states.at(-1).canSend,false);
  stop();const length=states.length;f.setState(state=>({...state,draft:'继续编辑'}));assert.equal(states.length,length);
});

test('typing during asynchronous registration leaves draft untouched and releases only unattached registrations',async()=>{
  const f=harness((request,env)=>{if(request.event?.state==='registered') env.set(s=>({...s,draft:'用户刚输入的新文字',draftRev:5}));});
  await assert.rejects(f.subject.append(f.batch,f.item),/草稿发生变化/);assert.equal(f.state().draft,'用户刚输入的新文字');assert.deepEqual(f.state().attachmentIds,['user-image','user-file']);assert.equal(f.released.length,2);assert.equal(f.subject.rows[0].status,'pending');
});

test('busy session rejects sync; unknown registration and partial append never trigger automatic retry or cleanup',async()=>{
  const f=harness();f.setRunning(true);await assert.rejects(f.subject.append(f.batch,f.item),/锁定/);assert.equal(f.calls,0);
  const g=harness();g.conv.createDrafts=()=>{throw Error('unknown registration');};await assert.rejects(g.subject.append(g.batch,g.item));assert.equal(g.subject.fault,true);assert.equal(g.released.length,0);assert.equal(g.events.at(-1).event.state,'uncertain');
});

test('a rejected append retains all user data and is reported uncertain, without rollback',async()=>{
  const f=harness();f.input.addAttachments=()=>false;await assert.rejects(f.subject.append(f.batch,f.item),/拒绝/);assert.equal(f.state().draft,'用户已有文字');assert.deepEqual(f.state().attachmentIds,['user-image','user-file']);assert.equal(f.released.length,0);assert.equal(f.subject.rows[0].status,'uncertain');
});

test('cards count only owned pending attachments and show removed/partial native state honestly',()=>{
  const f=harness(); f.conv.fileUploads={subscribe:()=>()=>{},getSnapshot:()=>({'ann-note':{status:'ready'}})}; const row={id:'x',target:{sessionId:'session'},item:f.item,ids:['ann-image','ann-note'],status:'attached'}; f.subject.update(row);
  let native={...f.state(),attachmentIds:['user-image','ann-image','ann-note']};
  const scope={NativeDelivery:class{},nativeServiceIdentity:value=>value,h:(type,props,...children)=>({type,props,children}),useSyncExternalStore:(_,snapshot)=>snapshot(),useState:()=>['',()=>{}],useRef:()=>({current:null}),React:{useId:()=> 'annotation-popover'},useEffect:()=>{}};
  vm.runInNewContext(composer+'\nglobalThis.Card=AnnotationCards;',scope);
  const props={composer:f.subject,sessionId:'session',useInput:fn=>fn(native)};
  assert.match(JSON.stringify(scope.Card(props)),/1条注释/);assert.match(JSON.stringify(scope.Card(props)),/图文已附加/);
  native={...native,attachmentIds:['user-image','ann-image']};assert.match(JSON.stringify(scope.Card(props)),/附件不完整/);
  native={...native,attachmentIds:['user-image']};assert.equal(scope.Card(props),null);
});


test('annotation grouping hides only verified owned uploads; collisions and incomplete delivery stay native',()=>{
  const scope={NativeDelivery:class{}};vm.runInNewContext(composer+'\nglobalThis.rules=annotationAttachmentStyle;',scope);
  const rows=[{id:'one',ids:['png','txt'],status:'attached'}];
  const image={id:'png',kind:'image',previewUrl:'blob:owned',file:{name:'annotation-one.png'}},note={id:'txt',kind:'file',file:{name:'annotation-one.txt'}},user={id:'user',kind:'file',file:{name:'notes.txt'}};
  const state={attachmentIds:['user','png','txt']};
  const css=scope.rules(rows,state,[user,image,note],'session');
  assert.match(css,/blob:owned/);assert.match(css,/annotation-one.txt/);assert.doesNotMatch(css,/notes.txt/);assert.doesNotMatch(css,/> \._54WpYG_rail/);
  assert.match(scope.rules(rows,{attachmentIds:['png','txt']},[image,note],'session'),/> \._54WpYG_rail/);
  assert.equal(scope.rules(rows,{attachmentIds:['png']},[image,note],'session'),'');
  assert.equal(scope.rules([{...rows[0],status:'uncertain'}],state,[user,image,note],'session'),'');
  assert.equal(scope.rules(rows,state,[user,image,note,{...note,id:'user-same-name'}],'session'),'');
});

async function recoveryFixture() {
  const f=harness();f.item.capture.annotationId='00000000-0000-4000-8000-000000000001';
  await f.subject.append(f.batch,f.item);
  f.item.sha256=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(f.item.png,'base64'))).toString('hex');
  f.batch.items=[f.item]; f.deliveries=f.events.filter(e=>e.event).map(e=>e.event);
  f.subject.rows=[];f.storage.setItem('dsh.annotator.pending.v1','[]');
  f.subject.api=async request=>{
    if(request.action==='list') return [{id:f.batch.id,target:f.batch.target}];
    if(request.action==='read') return {batch:f.batch,deliveries:f.deliveries};
    if(request.action==='status')return {instanceId:'host',compatibleHost:true};
    throw Error('recovery must not mutate');
  };
  f.recover=()=>f.subject.recover('session',f.state().attachmentIds,f.conv,()=>true);
  return f;
}

test('reload recovers delivered annotation from journal IDs and exact original bytes without rewriting draft or registering files',async()=>{
  const f=await recoveryFixture(),before=JSON.stringify(f.state()),events=f.events.length;
  await f.recover();assert.equal(f.subject.rows.length,1);assert.equal(f.subject.rows[0].item.comment,'请修改标题');
  await f.recover();assert.equal(f.subject.rows.length,1);assert.equal(f.calls,1);assert.equal(f.events.length,events);assert.equal(JSON.stringify(f.state()),before);
});

test('recovery refuses renamed/copied files, changed contents, mismatched target or uncertain delivery',async()=>{
  for(const change of [
    f=>{f.deliveries.at(-1).knownAttachmentIds=['copied-image','copied-note'];},
    f=>{const a=[...f.registry.values()][0];a.file=new File(['wrong bytes'],a.file.name);},
    f=>{const a=[...f.registry.values()][1];a.file=new File(['wrong comment'],a.file.name);},
    f=>{f.deliveries.at(-1).target={workspaceId:'other',sessionId:'session'};},
    f=>{f.deliveries.at(-1).state='uncertain';},
    f=>{f.input.removeAttachment(f.state().attachmentIds.at(-1));},
    f=>{f.batch.contentSha256='changed';}
  ]) {
    const f=await recoveryFixture();change(f);const before=JSON.stringify(f.state());await f.recover();
    assert.equal(f.subject.rows.length,0);assert.equal(f.calls,1);assert.equal(JSON.stringify(f.state()),before);
  }
});

test('recovery cancelled on unmount cannot attach stale display ownership',async()=>{
  const f=await recoveryFixture();let active=true;const api=f.subject.api;
  f.subject.api=async request=>{const result=await api(request);if(request.action==='read')active=false;return result;};
  await f.subject.recover('session',f.state().attachmentIds,f.conv,()=>active);assert.equal(f.subject.rows.length,0);
});

async function pendingFixture() {
  const f=harness();f.item.capture.annotationId='00000000-0000-4000-8000-000000000002';
  f.item.sha256=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(f.item.png,'base64'))).toString('hex');
  f.batch.items=[f.item];
  const api=async request=>{
    if(request.action==='list')return [{id:f.batch.id,target:f.batch.target}];
    if(request.action==='read')return {batch:f.batch,deliveries:f.events.filter(row=>row.event).map(row=>row.event)};
    return f.api(request);
  };
  f.subject.api=api;
  f.reload=()=>{
    f.lifetime.abort();f.lifetime=new AbortController();
    f.registry.clear();f.setState(s=>({...s,attachmentIds:['user-image','user-file']}));
    f.subject=new f.Subject(f.ctx,f.lifetime.signal,api,f.storage);f.subject.compatibility=async()=>({instanceId:'host'});
  };
  f.recover=()=>f.subject.recover('session',f.state().attachmentIds,f.conv,()=>true);
  return f;
}

test('explicit original restore rebuilds one count card and exact PNG/TXT without rewriting original or user draft',async()=>{
  const f=await pendingFixture(),before=JSON.stringify(f.batch);
  await f.subject.restore(f.batch.id,f.item.capture.annotationId);
  assert.equal(f.subject.rows.length,1);assert.equal(f.subject.rows[0].status,'attached');
  assert.equal(JSON.stringify(f.batch),before);assert.equal(f.state().draft,'用户已有文字');
  assert.deepEqual(f.state().attachmentIds.slice(0,2),['user-image','user-file']);
  const image=[...f.registry.values()][0];assert.equal(Buffer.from(await image.file.arrayBuffer()).toString('base64'),png);
  const note=[...f.registry.values()][1];assert.match(await note.file.text(),/请修改标题/);
  await f.subject.restore(f.batch.id,f.item.capture.annotationId);assert.equal(f.calls,1);
});

test('tab refresh and service restart restore saved pending annotations once and preserve existing text, references and attachments',async()=>{
  const f=await pendingFixture();await f.subject.append(f.batch,f.item);
  const oldIds=[...f.subject.rows[0].ids];f.reload();
  await Promise.all([f.recover(),f.recover()]);
  assert.equal(f.calls,2);assert.equal(f.subject.rows.length,1);assert.equal(f.subject.rows[0].status,'attached');
  assert.equal(f.state().draft,'用户已有文字');assert.equal(f.state().draftRev,4);assert.deepEqual(f.state().occurrences,[{ref:'existing'}]);
  assert.deepEqual(f.state().attachmentIds.slice(0,2),['user-image','user-file']);assert.equal(f.state().attachmentIds.length,4);
  assert.ok(f.subject.rows[0].ids.every(id=>!oldIds.includes(id)));
  f.reload();await f.recover();assert.equal(f.calls,3);assert.equal(f.subject.rows.length,1);
});

test('ordinary rerenders do not duplicate attachments and a second tab has no restoration intent',async()=>{
  const f=await pendingFixture();await f.subject.append(f.batch,f.item);await f.recover();await f.recover();assert.equal(f.calls,1);
  f.reload();f.storage.setItem('dsh.annotator.pending.v1','[]');await f.recover();assert.equal(f.calls,1);assert.equal(f.subject.rows.length,0);
});

test('card recovery survives Cordis proxy rerenders and attachment changes while restoring multiple pending annotations',async()=>{
  const f=await pendingFixture();
  const second={...f.item,capture:{...f.item.capture,annotationId:'00000000-0000-4000-8000-000000000003'}};
  f.batch.items.push(second);
  await f.subject.append(f.batch,f.item);await f.subject.append(f.batch,second);f.reload();
  const get=f.ctx.get;f.ctx.get=key=>key==='conversation'?new Proxy(f.conv,{get:(target,key)=>key===f.original?target:target[key]}):get(key);
  const hooks=[],jobs=[],errors=[];let index=0,scheduled=false;
  const scope={NativeDelivery:class{},nativeServiceIdentity:value=>value?.[f.original]??value,
    h:(type,props,...children)=>({type,props,children}),useSyncExternalStore:(_,snapshot)=>snapshot(),useState:()=>['',()=>{}],React:{useId:()=> 'recovery-popover'},
    useRef:value=>{const i=index++;return hooks[i]??=( {current:value} );},
    useEffect:(effect,deps)=>{const i=index++,old=hooks[i];if(old && deps.every((value,i)=>Object.is(value,old.deps[i])))return;old?.dispose?.();hooks[i]={deps,dispose:effect()};}
  };
  vm.runInNewContext(composer+'\nglobalThis.Card=AnnotationCards;',scope);
  const recover=f.subject.recover.bind(f.subject);f.subject.recover=(...args)=>{const job=recover(...args);jobs.push(job.catch(error=>errors.push(error)));return job;};
  const render=()=>{index=0;scope.Card({composer:f.subject,sessionId:'session',useInput:fn=>fn(f.state())});};
  const schedule=()=>{if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;render();});};
  const stopRows=f.subject.subscribe(schedule),stopInput=f.input.state.subscribe(schedule);render();
  for(let turn=0;turn<12;turn++){await Promise.all(jobs.splice(0));await new Promise(resolve=>setImmediate(resolve));if(!jobs.length&&!scheduled)break;}
  stopRows();stopInput();hooks.forEach(hook=>hook?.dispose?.());
  assert.deepEqual(errors,[]);assert.equal(f.calls,4);
  assert.equal(f.subject.rows.filter(row=>row.status==='attached').length,2);
  assert.equal(f.state().attachmentIds.length,6);assert.equal(f.state().draft,'用户已有文字');
});

test('manual removal and native submission/queue transitions retire restoration intent before reload',async()=>{
  for(const change of [
    async f=>f.subject.remove(f.item.capture.annotationId),
    async f=>f.input.removeAttachment(f.subject.rows[0].ids[0]),
    async f=>f.setState(s=>({...s,phase:'submitting'})),
    async f=>f.setState(s=>({...s,queue:[{id:'queued'}]}))
  ]){
    const f=await pendingFixture();await f.subject.append(f.batch,f.item);await change(f);
    assert.equal(f.storage.getItem('dsh.annotator.pending.v1'),'[]');
    f.reload();f.setState(s=>({...s,phase:'plain',queue:[]}));await f.recover();assert.equal(f.calls,1);assert.equal(f.subject.rows.length,0);
  }
});

test('native send removes attachment-only drafts without spurious recovery errors while the model is running',async()=>{
  const f=await pendingFixture();await f.subject.append(f.batch,f.item);
  f.setState(s=>({...s,attachmentIds:[]}));f.setRunning(true);
  const events=f.events.length;await f.recover();
  assert.equal(f.storage.getItem('dsh.annotator.pending.v1'),'[]');assert.equal(f.events.length,events);assert.equal(f.calls,1);
});

test('toolbar sends the current draft only on a trusted click through the native submit action',async()=>{
  const f=await pendingFixture();f.setState(s=>({...s,attachmentIds:[]}));await f.subject.append(f.batch,f.item);
  let ready=false,submits=0;f.conv.fileUploads={getSnapshot:()=>Object.fromEntries(f.subject.rows.map(row=>[row.ids[1],{status:ready?'ready':'uploading'}]))};
  f.input.submit=(mode,source)=>{assert.equal(mode,'queue');assert.equal(source,'click');submits++;};
  await assert.rejects(f.subject.submit(f.batch.target,{isTrusted:false}),/点击/);assert.equal(submits,0);
  await assert.rejects(f.subject.submit(f.batch.target,{isTrusted:true}),/未就绪/);assert.equal(submits,0);
  ready=true;const before=JSON.stringify(f.state());await f.subject.submit(f.batch.target,{isTrusted:true});assert.equal(submits,1);assert.equal(JSON.stringify(f.state()),before);
  f.setRunning(true);await assert.rejects(f.subject.submit(f.batch.target,{isTrusted:true}),/锁定/);assert.equal(submits,1);
  f.setRunning(false);f.subject.compatibility=async()=>{f.setState(s=>({...s,draft:'点击后新输入',draftRev:5}));};
  await assert.rejects(f.subject.submit(f.batch.target,{isTrusted:true}),/已变化/);assert.equal(submits,1);assert.equal(f.state().draft,'点击后新输入');
});

test('history change retains a review card but never silently reattaches a possibly sent annotation',async()=>{
  const f=await pendingFixture();await f.subject.append(f.batch,f.item);f.reload();
  f.setHistory([{type:'event',event:{seq:10,type:'user/message',data:{}}}]);await f.recover();
  assert.equal(f.calls,1);assert.equal(f.subject.rows[0].status,'uncertain');assert.match(f.subject.rows[0].error,/会话或附件状态已变化/);
});

test('unavailable storage stops before registering files; uncertain registration is never replayed after reload',async()=>{
  const f=await pendingFixture();f.subject.storage={getItem:()=>null,setItem(){throw Error('storage denied');}};
  await assert.rejects(f.subject.append(f.batch,f.item),/storage denied/);assert.equal(f.calls,0);
  const g=await pendingFixture();g.conv.createDrafts=()=>{throw Error('unknown registration');};
  await assert.rejects(g.subject.append(g.batch,g.item));g.reload();await g.recover();
  assert.equal(g.subject.rows[0].status,'uncertain');assert.equal(g.calls,0);
});

test('partial or same-name native attachments and changed original identity cannot be duplicated by recovery',async()=>{
  const f=await pendingFixture();await f.subject.append(f.batch,f.item);f.reload();
  const name=`annotation-${f.item.capture.annotationId}.png`;
  f.registry.set('user-copy',{id:'user-copy',kind:'image',file:new File([Buffer.from(png,'base64')],name)});
  f.setState(s=>({...s,attachmentIds:[...s.attachmentIds,'user-copy']}));
  await assert.rejects(f.recover(),/同名附件/);assert.equal(f.calls,1);assert.ok(f.state().attachmentIds.includes('user-copy'));
  const g=await pendingFixture();await g.subject.append(g.batch,g.item);g.reload();g.batch.contentSha256='changed';
  await assert.rejects(g.recover(),/原件不一致/);assert.equal(g.calls,1);
});
