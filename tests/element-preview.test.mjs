import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../dev/annotator.js',import.meta.url),'utf8');
const scope={getComputedStyle:target=>({getPropertyValue:key=>target.style.getPropertyValue(key)||target.computed[key]||'0px'}),CSS:{supports:(key,value)=>value!=='invalid'}};
vm.runInNewContext(source.slice(source.indexOf('  const FIELDS'),source.indexOf('  const script'))+'\nglobalThis.Preview=ElementPreview;globalThis.Reload=DevelopmentReload;',scope);
function target(){
 const values=new Map([['color',{value:'red',priority:'important'}]]);
 return {localName:'button',textContent:'原始文字',childElementCount:0,isConnected:true,computed:{'font-size':'16px',width:'100px'},hasAttribute:()=>true,removeAttribute(){},style:{get length(){return values.size;},getPropertyValue:key=>values.get(key)?.value||'',getPropertyPriority:key=>values.get(key)?.priority||'',setProperty:(key,value,priority='')=>values.set(key,{value,priority}),removeProperty:key=>values.delete(key)}};
}
test('preview applies edited text and properties, records before/after, and cancel restores original value and priority',()=>{
 const el=target(),preview=new scope.Preview(el);preview.set('text','预览文字');preview.set('color','blue');preview.set('width','180px');
 assert.equal(el.textContent,'预览文字');assert.equal(el.style.getPropertyValue('width'),'180px');assert.equal(preview.describe()[0].before,'原始文字');assert.equal(preview.describe()[0].after,'预览文字');
 preview.rollback();assert.equal(el.textContent,'原始文字');assert.equal(el.style.getPropertyValue('color'),'red');assert.equal(el.style.getPropertyPriority('color'),'important');assert.equal(el.style.getPropertyValue('width'),'');
});
test('editing back to original clears requested change; nested and invalid edits do not mutate the page',()=>{
 const el=target(),preview=new scope.Preview(el);preview.set('width','180px');preview.set('width','100px');assert.equal(preview.changes.size,0);assert.equal(el.style.getPropertyValue('width'),'');
 assert.throws(()=>preview.set('color','invalid'));assert.equal(el.style.getPropertyValue('color'),'red');
 el.childElementCount=1;assert.throws(()=>preview.set('text','erase children'));assert.equal(el.textContent,'原始文字');
});
test('cancel preserves unrelated page changes and stop reverses successive saved previews in order',()=>{
 const el=target(),first=new scope.Preview(el);first.set('color','blue');const second=new scope.Preview(el);second.set('color','green');second.set('width','180px');el.style.setProperty('height','75px');
 second.rollback();assert.equal(el.style.getPropertyValue('color'),'blue');first.rollback();assert.equal(el.style.getPropertyValue('color'),'red');assert.equal(el.style.getPropertyValue('height'),'75px');
 const third=new scope.Preview(el);third.set('color','blue');el.style.setProperty('color','purple');third.rollback();assert.equal(el.style.getPropertyValue('color'),'purple');
});

test('development reload waits for stable changed content, survives read failures and stops on page disposal',async()=>{
 let version='a',changes=0,fail=false;const watcher=new scope.Reload(async()=>{if(fail)throw Error('offline');return version;},()=>changes++);
 await watcher.check();assert.equal(changes,0);version='b';await watcher.check();assert.equal(changes,0);
 version='c';await watcher.check();assert.equal(changes,0);await watcher.check();assert.equal(changes,1);
 fail=true;await watcher.check();assert.equal(changes,1);watcher.closed=true;fail=false;await watcher.check();assert.equal(changes,1);
});
