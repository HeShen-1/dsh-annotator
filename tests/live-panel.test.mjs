import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {BatchStore} from '../src/store.mjs';
import {liveSelection} from '../src/client/live.mjs';
import {annotationText} from '../src/client/adapter.mjs';
const source=(await readFile(new URL('../src/client/panel.mjs',import.meta.url),'utf8')).replace(/^export /gm,'');
const png=(await readFile(new URL('fixtures/001.png',import.meta.url))).toString('base64');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function find(tree,predicate){if(!tree || typeof tree!=='object')return;if(predicate(tree))return tree;for(const child of tree.children||[]){const found=find(child,predicate);if(found)return found;}}
function setup(api,append,restore=async()=>{}){
 let cursor=0;const hooks=[];let bridge;
 const slot=init=>{const i=cursor++;if(!(i in hooks))hooks[i]=init();return i;};
 const React={createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity).filter(v=>v!=null&&v!==false)}),useState(init){const i=slot(()=>typeof init==='function'?init():init);return[hooks[i],v=>hooks[i]=typeof v==='function'?v(hooks[i]):v];},useRef:init=>hooks[slot(()=>({current:init}))],useEffect(){},useSyncExternalStore:(_,get)=>get()};
 class Capture{constructor(callback){this.callback=callback;this.state='stopped';}stop(){this.state='stopped';this.callback(this.state);}async start(){this.state='sharing';this.callback(this.state);return true;}async frame(){return{canvas:{width:800,height:600},context:{frameId:'frame'}};}async crop(frame,rect){return{png,capture:{...frame.context,rect}};}}
 class Bridge{constructor(frame,url,receive){this.receive=receive;this.sent=[];bridge=this;}close(){}async ask(){return true;}send(type,value){this.sent.push({type,value});}}
 const scope={React,ScreenCapture:Capture,PageBridge:Bridge,NativeDelivery:class{},annotationApi:api,annotationText,liveSelection,crypto,AbortController,AbortSignal,URL,location:{origin:'http://127.0.0.1:3080'},localPageAddress:value=>value,PINS:{oneClickValidated:true}};
 vm.runInNewContext(source+'\nglobalThis.Panel=AnnotationPanel;',scope);
 const props={ctx:{workspaces:{list:{getSnapshot:()=>({items:[{workspaceId:'workspace',sessionIds:['session']}]})}}},sessionId:'session',useTabInfo:()=>({tab:{visible:true}}),lifetime:new AbortController().signal,captures:new Set(),composer:{append,restore,remove:async()=>{}}};
 const render=()=>{cursor=0;return scope.Panel(props);};
 return{render,get bridge(){return bridge;},async start(){let tree=render();find(tree,n=>n.props['aria-label']==='网页地址').props.onChange({target:{value:'http://127.0.0.1:43123/'}});tree=render();find(tree,n=>n.props.className==='ann-address').props.onSubmit({preventDefault(){}});await tick();tree=render();const iframe=find(tree,n=>n.type==='iframe');iframe.props.ref.current={};iframe.props.onLoad();await tick();tree=render();find(tree,n=>n.props.className==='ann-toggle').props.onClick();await tick();render();}};
}
const payload={snapshot:{kind:'element',page:'http://127.0.0.1:43123/',rect:{x:10,y:20,width:100,height:40},viewport:{width:800,height:600,scrollX:0,scrollY:0},element:{tag:'h1',text:'title',changes:[{property:'color',before:'red',after:'blue'}]}},comment:'keep original'};
test('live confirmation saves durable originals before attachment sync; repeated event cannot duplicate it',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'dom-panel-'));try{
  const store=new BatchStore(dir);let release,saves=0,syncs=0,complete;const completed=new Promise(resolve=>complete=resolve);
  const f=setup(async request=>{assert.equal(request.action,'save');saves++;await new Promise(resolve=>release=resolve);return store.save(request.batch);},async(batch,item)=>{syncs++;const restored=(await store.read(batch.id)).items[0];assert.equal(restored.comment,item.comment);assert.deepEqual(restored.capture.selection.element.changes,[{property:'color',before:'red',after:'blue'}]);complete();});
  await f.start();f.bridge.receive({type:'save',value:payload});await tick();f.bridge.receive({type:'save',value:payload});await tick();assert.equal(saves,1);release();await completed;assert.equal(syncs,1);assert.equal((await store.list()).length,1);assert.ok(f.bridge.sent.some(row=>row.type==='result'&&row.value.ok));
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('save failure retains editor; sync failure still acknowledges saved original without claiming delivery',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'dom-panel-'));try{
 const store=new BatchStore(dir);let fail=true;
 const f=setup(async request=>{if(fail)throw Error('disk failure');return store.save(request.batch);},async()=>{throw Error('draft busy');});await f.start();f.bridge.receive({type:'save',value:payload});await tick();assert.ok(f.bridge.sent.some(row=>row.value?.error==='disk failure'));assert.equal((await store.list()).length,0);
 fail=false;f.render();let confirmed;const confirmation=new Promise(resolve=>confirmed=resolve);const send=f.bridge.send.bind(f.bridge);f.bridge.send=(type,value)=>{send(type,value);if(value?.ok)confirmed();};f.bridge.receive({type:'save',value:payload});await confirmation;assert.equal((await store.list()).length,1);await tick();const tree=f.render();assert.match(JSON.stringify(tree),/输入框同步待核对/);assert.ok(f.bridge.sent.some(row=>row.value?.ok));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('originals toolbar toggles drawer open and closed while annotation stays active',async()=>{
 const f=setup(async()=>({}),async()=>{});await f.start();
 f.bridge.receive({type:'originals'});assert.ok(find(f.render(),n=>n.type==='aside'));
 f.bridge.receive({type:'originals'});assert.equal(find(f.render(),n=>n.type==='aside'),undefined);
 f.bridge.receive({type:'originals',value:'marker-id'});assert.ok(find(f.render(),n=>n.type==='aside'));
 assert.equal(f.bridge.sent.some(message=>message.type==='stop'),false);
});

test('saved live annotations expose an explicit restore action scoped to the original session',async()=>{
 const batch={id:'saved',target:{workspaceId:'workspace',sessionId:'session'},items:[{png,comment:'字母改成B',capture:{annotationId:'annotation-id'}}]};
 let restored;
 const f=setup(async request=>request.action==='list'?[{id:batch.id}]:{batch,deliveries:[{state:'delivered'}]},async()=>{},async(...args)=>restored=args);
 await f.start();f.bridge.receive({type:'originals'});
 const button=(label)=>find(f.render(),node=>node.type==='button'&&node.children.includes(label));
 await button('查找已保存原件').props.onClick();await button('恢复并核对此批').props.onClick();
 assert.equal(button('恢复到输入框').props.disabled,false);
 await button('恢复到输入框').props.onClick();assert.deepEqual(restored,['saved','annotation-id']);
 batch.target.sessionId='another';assert.equal(button('恢复到输入框').props.disabled,true);
});
