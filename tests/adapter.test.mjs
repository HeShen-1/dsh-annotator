import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeSessionIdle} from '../src/client/adapter.mjs';

const event = (type,data) => ({type:'event',event:{type,data}});
function setup() {
  const state={openState:'open',running:false,removed:false,pendingSubmissions:[]};
  const inbox={'next-turn':[],'next-step':[]}, window={entries:[]};
  return {state,inbox,window,binding:{session:{getSnapshot:()=>state,projections:{faceOf:()=>({getSnapshot:()=>inbox})}},eventSource:{getSnapshot:()=>window}}};
}
test('empty open session is idle; unknown or conflicting states are refused',()=>{
  const f=setup(); assert.equal(nativeSessionIdle(f.binding),true);
  for(const key of ['running','removed','awaitingFirstTurn','promptError','openError']) {
    f.state[key]=true; assert.equal(nativeSessionIdle(f.binding),false,key); delete f.state[key];
  }
  f.state.openState='loading'; assert.equal(nativeSessionIdle(f.binding),false);
  f.state.openState='open'; f.inbox['next-step']=[{}]; assert.equal(nativeSessionIdle(f.binding),false);
});
test('retained transcript echo needs matching durable admission and its own completed turn',()=>{
  const f=setup(); f.state.pendingSubmissions=[{requestId:'old',placement:'transcript'}];
  assert.equal(nativeSessionIdle(f.binding),false);
  f.window.entries=[event('turn/start',{turn:1}),event('user/message',{source:{kind:'user',rpcId:'old'}})];
  assert.equal(nativeSessionIdle(f.binding),false);
  f.window.entries.push(event('turn/end',{turn:2})); assert.equal(nativeSessionIdle(f.binding),false);
  f.window.entries.push(event('turn/end',{turn:1})); assert.equal(nativeSessionIdle(f.binding),true);
  f.state.pendingSubmissions.push({requestId:'new',placement:'transcript'}); assert.equal(nativeSessionIdle(f.binding),false);
});
test('queued, steering, truncated history and transient lookalikes cannot prove idle',()=>{
  for(const placement of ['queued','steering','transcript']) {
    const f=setup(); f.state.pendingSubmissions=[{requestId:'x',placement}];
    f.window.entries=[event('user/message',{source:{kind:'user',rpcId:'x'}}),event('turn/end',{turn:1})];
    assert.equal(nativeSessionIdle(f.binding),false);
    f.window.entries.unshift(event('turn/start',{turn:1}));
    assert.equal(nativeSessionIdle(f.binding),placement==='transcript');
    f.window.entries[1].type='transient'; assert.equal(nativeSessionIdle(f.binding),false);
  }
});
