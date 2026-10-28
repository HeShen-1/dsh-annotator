// Controlled adapter logic proof only. No claim of native browser fault reproduction.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NativeDelivery} from '../src/client/adapter.mjs';

globalThis.ORIGINAL=Symbol('test service identity');
globalThis.document={querySelector:()=>({})};
function setup({after=1,failJournal=false,missing=false}={}) {
  const journal=[],registry=new Map([['existing',{id:'existing'}]]),releases=[],writes=[];
  const state={phase:'plain',draft:'',attachmentIds:[],occurrences:[],queue:[],draftRev:0};
  const input={state:{getSnapshot:()=>state},setDraft:value=>writes.push(value),addAttachments:()=>{throw Error('unexpected input mutation');}};
  const snapshot={openState:'open',pendingSubmissions:[]};
  const binding={ctx:{},session:{getSnapshot:()=>snapshot,projections:{faceOf:()=>({getSnapshot:()=>({'next-turn':[],'next-step':[]})})}},eventSource:{getSnapshot:()=>({entries:[]})}};
  let released=0,registered=0;
  const services={connection:{generation:{getSnapshot:()=>1}},sessions:{retain:()=>({ready:Promise.resolve(binding),release:()=>released++})},conversation:{input:{for:()=>input},blocks:{storeFor:()=>({getSnapshot:()=>null})},createDrafts:(_id,files)=>{
    for(const file of files){const id='new-'+(++registered);registry.set(id,{id,file});if(registered===after)throw new Error('controlled catchable registration failure');}
    throw Error('test setup failed');
  },releaseDraftAttachment:id=>{releases.push(id);registry.delete(id);}}};
  if(missing)delete services.conversation;
  const ctx={get:name=>services[name],sidebarRight:{mounted:{getSnapshot:()=>'session'}},workspaces:{list:{getSnapshot:()=>({items:[{workspaceId:'workspace',sessionIds:['session']}]})}}};
  const batch={id:'batch',contentSha256:'fixture',target:{sessionId:'session',workspaceId:'workspace'},items:[1,2,3].map(number=>({number,png:'AA=='}))};
  const host={compatibleHost:true,instanceId:'host'};
  const api=async request=>{
    if(request.action==='read')return {batch,deliveries:structuredClone(journal)};
    if(request.action==='status')return host;
    if(request.action==='record'){
      if(failJournal&&request.event.state==='uncertain')throw Error('controlled journal failure');
      journal.push(structuredClone(request.event));return {};
    }
    throw Error('unexpected action');
  };
  const make=()=>{const adapter=new NativeDelivery(ctx,new AbortController().signal,api);adapter.compatibility=async()=>host;return adapter;};
  return {make,journal,registry,releases,writes,get released(){return released;}};
}
for(const after of [1,2])test(`catch after ${after} registry inserts preserves unknown and existing ids; retry stays locked`,async()=>{
  const f=setup({after}),adapter=f.make();
  await assert.rejects(adapter.deliver('batch'),/部分交付／待核对/);
  assert.deepEqual([...f.registry.keys()],['existing',...Array.from({length:after},(_,i)=>'new-'+(i+1))]);
  assert.deepEqual(f.releases,[]);assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.journal.map(e=>e.state),['started','uncertain']);
  assert.ok(f.journal.every(e=>e.knownAttachmentIds.length===0));
  assert.equal(adapter.busy,false);assert.equal(adapter.fault,true);assert.equal(f.released,1);
  await assert.rejects(f.make().deliver('batch'),/此批已有交付尝试/);
  assert.equal(f.journal.length,2);assert.equal(f.registry.size,after+1);
});
test('failed uncertain write still leaves started preventing repeat registration',async()=>{
  const f=setup({failJournal:true});await assert.rejects(f.make().deliver('batch'),/部分交付／待核对/);
  assert.deepEqual(f.journal.map(e=>e.state),['started']);
  await assert.rejects(f.make().deliver('batch'),/此批已有交付尝试/);
  assert.equal(f.registry.size,2);assert.deepEqual(f.releases,[]);
});
test('missing conversation after compatibility fails before journal, retain or input',async()=>{
  const f=setup({missing:true}),adapter=f.make();await assert.rejects(adapter.deliver('batch'),/原生附图能力缺失/);
  assert.equal(adapter.fault,true);assert.equal(adapter.busy,false);assert.equal(f.released,0);
  assert.deepEqual(f.journal,[]);assert.deepEqual(f.writes,[]);assert.deepEqual([...f.registry.keys()],['existing']);
});
