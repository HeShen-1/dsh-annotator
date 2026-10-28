/* Development-only opt-in. Optional same-origin file watching; no model or draft access. */
(() => {
  'use strict';
  const FIELDS = [
    ['text', '文本', 'text'], ['color', '文本颜色', 'color'], ['background-color', '背景', 'color'], ['opacity', '不透明度', 'number'],
    ['font-family', '字体', 'text'], ['font-size', '字号', 'px'], ['font-weight', '字重', 'number'],
    ['border-radius', '边框圆角', 'px'], ['border-color', '边框颜色', 'color'], ['border-width', '边框宽度', 'px'],
    ['width', '宽度', 'px'], ['height', '高度', 'px'],
    ['padding-top', '上内边距', 'px'], ['padding-right', '右内边距', 'px'], ['padding-bottom', '下内边距', 'px'], ['padding-left', '左内边距', 'px'],
    ['margin-top', '上外边距', 'px'], ['margin-right', '右外边距', 'px'], ['margin-bottom', '下外边距', 'px'], ['margin-left', '左外边距', 'px'],
  ];
  // Own only the properties changed by this editor; retain original inline priorities.
  class ElementPreview {
    constructor(target) {
      this.target = target; this.changes = new Map(); this.hadStyle = target.hasAttribute('style');
      const style = getComputedStyle(target);
      this.before = Object.fromEntries(FIELDS.map(([key]) => [key, key === 'text' ? target.textContent : style.getPropertyValue(key)]));
      this.textEditable = !target.childElementCount && !['input','textarea','select','script','style','iframe','canvas'].includes(target.localName) && this.before.text.length <= 1000;
    }
    set(key, value) {
      const field = FIELDS.find(field => field[0] === key);
      if (!field || !this.target.isConnected) throw Error('元素已变化，请取消后重新选择');
      if (key === 'text' && (!this.textEditable || this.target.childElementCount || value.length > 1000)) throw Error('请选择没有嵌套元素的文字进行修改');
      if (key !== 'text' && (!value || value.length > 256 || !CSS.supports(key, value))) throw Error('属性值无效');
      const existing = this.changes.get(key);
      if (value === this.before[key]) { if (existing) this.restore(key, existing); this.changes.delete(key); return; }
      const entry = existing || { before: this.before[key], value: key === 'text' ? this.target.textContent : this.target.style.getPropertyValue(key), priority: this.target.style.getPropertyPriority(key) };
      if (key === 'text') this.target.textContent = value;
      else this.target.style.setProperty(key, value, 'important');
      entry.after = key === 'text' ? this.target.textContent : this.target.style.getPropertyValue(key);
      this.changes.set(key, entry);
    }
    restore(key, entry) {
      if (key === 'text') { if (!this.target.childElementCount && this.target.textContent === entry.after) this.target.textContent = entry.value; }
      else if (this.target.style.getPropertyValue(key) === entry.after && this.target.style.getPropertyPriority(key) === 'important') {
        if (entry.value) this.target.style.setProperty(key, entry.value, entry.priority); else this.target.style.removeProperty(key);
      }
      if (!this.hadStyle && !this.target.style.length) this.target.removeAttribute('style');
    }
    rollback() { for (const [key, entry] of [...this.changes].reverse()) this.restore(key, entry); this.changes.clear(); }
    describe() { return [...this.changes].map(([property, entry]) => ({ property, label: FIELDS.find(field => field[0] === property)[1], before: entry.before, after: entry.after })); }
  }
  class DevelopmentReload {
    constructor(read, changed) { this.read=read;this.changed=changed;this.version=null;this.pending=false;this.closed=false; }
    async check() {
      if(this.checking || this.closed)return;
      this.checking=true;
      try {
        const version=await this.read();
        if(this.closed)return;
        if(this.version!==null && this.version!==version)this.pending=true;
        else if(this.pending)this.changed(); // wait for one stable poll after file writes
        this.version=version;
      } catch {} finally {this.checking=false;}
    }
  }
  const script = document.currentScript;
  const parentOrigin = script?.dataset.dshOrigin;
  if (script?.dataset.dev !== 'true' || !['localhost', '127.0.0.1'].includes(location.hostname) || window.parent === window) return;
  try { const origin = new URL(parentOrigin); if (origin.origin !== parentOrigin || origin.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(origin.hostname) || !origin.port) return; } catch { return; }
  if (document.querySelector('[data-dsh-annotation-root]')) return;
  const protocol = 'dsh-annotator/dev-v1';
  let token, active = false, available = false, busy = false, selection = null, hovered, down, records = [], captureSnapshot, pendingComment;
  const previews = [];
  const host = document.createElement('div'); host.dataset.dshAnnotationRoot = '';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host{font:13px system-ui,sans-serif;color:#1c2535}*{box-sizing:border-box}[hidden]{display:none!important}
    button,input,textarea{font:inherit}button{cursor:pointer;border:1px solid #d9dfe8;border-radius:8px;background:white;color:#233045;padding:6px 10px}button:disabled{opacity:.4;cursor:default}button:hover:enabled{background:#edf3ff}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #347dff;outline-offset:2px}
    .box{position:fixed;border:2px solid #287bff;background:#287bff0c;pointer-events:none}.info{position:fixed;background:#fff;color:#253047;border:1px solid #dce2eb;border-radius:9px;padding:8px 10px;box-shadow:0 3px 12px #13233d1a;min-width:190px;max-width:300px;font:12px/1.6 ui-monospace,monospace;white-space:pre-line}
    .editor{position:fixed;width:320px;max-width:calc(100vw - 16px);margin:0;background:#fff;border:1px solid #e1e4e9;border-radius:24px;box-shadow:0 6px 24px #13233d26;pointer-events:auto;overflow:hidden}.compose{display:flex;align-items:center;gap:6px;padding:7px 9px}.compose textarea{flex:1;min-width:0;height:28px;max-height:84px;resize:none;border:0;padding:5px 0;background:#fff;color:#15243b;line-height:18px;outline-offset:0}.compose textarea:focus-visible{outline:none}.compose:focus-within{box-shadow:inset 0 0 0 1px #347dff30;border-radius:24px}.compose textarea::placeholder{color:#8b929c}.icon{display:grid;place-items:center;flex-shrink:0;width:28px;height:28px;border:0;border-radius:50%;padding:0;background:#f4f5f7}.icon svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.5}.icon[aria-expanded=true]{background:#e8efff;color:#2468df}.confirm{background:#2866de;color:white}.confirm:hover:enabled{background:#2056bb}
    .properties{max-height:min(350px,calc(100vh - 160px));overflow:auto;overscroll-behavior:contain;border-block:1px solid #eef0f3;padding:0 14px 8px}.element-tag{position:sticky;top:0;background:#f6f7f9;color:#637086;margin:0 -14px 6px;padding:8px 14px;font:12px ui-monospace,monospace}.field{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0;color:#667084}.field>span:first-child{flex:1}.value{display:flex;align-items:center;gap:5px;width:155px;border:1px solid #e1e4e9;border-radius:9px;padding:5px 7px;color:#8c929c}.value:focus-within{border-color:#347dff}.value input{width:100%;min-width:0;border:0;padding:0;background:transparent;color:#263449;outline:none}.value input:disabled{color:#8b929c}.value input[aria-invalid=true]{color:#bd342b}.unit{font-size:12px}.swatch{width:16px;height:16px;flex-shrink:0;border-radius:5px;border:1px solid #0001}.property-group{padding:6px 0;border-top:1px solid #eef0f3}.property-group summary{cursor:pointer;color:#667084;padding:4px 0}.field-note{font-size:11px;color:#7f8794;margin:4px 0 8px;line-height:1.5}
    .editor-foot{display:flex;justify-content:space-between;align-items:center;padding:7px 10px}.editor-foot button{border:0;border-radius:16px;padding:4px 9px}.editor-foot .icon{padding:0}.error{color:#a13328;font-size:12px;white-space:pre-wrap;max-height:80px;overflow:auto;padding:0 12px}.error:empty{display:none}
    .marker{position:fixed;min-width:23px;height:23px;border:1px solid white;background:#287bff;color:white;border-radius:50%;font:12px system-ui;pointer-events:auto;padding:0}
  </style><div class="box" hidden></div><div class="info" hidden></div><div class="markers"></div>
  <form class="editor" hidden>
    <div class="compose"><button type="button" class="icon" data-action="properties" aria-label="查看和修改元素信息" aria-expanded="false" title="查看和修改元素信息"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 6h5m4 0h7M2 14h9m4 0h3"/><circle cx="9" cy="6" r="2"/><circle cx="13" cy="14" r="2"/></svg></button><textarea aria-label="批注评论" placeholder="添加评论…" maxlength="16000" rows="1"></textarea><button class="icon confirm" type="submit" aria-label="保存批注" title="保存批注"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8"/></svg></button></div>
    <section class="properties" aria-label="元素信息" hidden></section><div class="error" role="status"></div>
    <div class="editor-foot" hidden><button type="button" data-action="cancel">取消</button><button class="icon confirm" type="submit" aria-label="保存批注" title="保存批注"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8"/></svg></button></div>
  </form>`;
  document.documentElement.append(host); host.hidden = true;
  const box = root.querySelector('.box'), info = root.querySelector('.info'), editor = root.querySelector('.editor'), text = root.querySelector('textarea'), error = root.querySelector('.error'), markers = root.querySelector('.markers');
  const properties = root.querySelector('.properties'), adjust = root.querySelector('[data-action="properties"]'), foot = root.querySelector('.editor-foot');
  const send = (type, value) => parent.postMessage({ protocol, token, type, value }, parentOrigin);
  const view = () => ({ width: innerWidth, height: innerHeight, scrollX, scrollY, dpr: devicePixelRatio });
  const clipped = rect => { const x = Math.max(0, rect.x), y = Math.max(0, rect.y); return { x, y, width: Math.max(0, Math.min(innerWidth, rect.x + rect.width) - x), height: Math.max(0, Math.min(innerHeight, rect.y + rect.height) - y) }; };
  const rawRect = target => { const r = target.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; };
  const currentRect = value => value.target ? (value.target.isConnected ? clipped(rawRect(value.target)) : null) : clipped({ x:value.pageX-scrollX, y:value.pageY-scrollY, width:value.width, height:value.height });
  function selector(target) { const parts = []; for (let node = target; node && parts.length < 6; node = node.parentElement) { let part = node.localName; if (node.id) { parts.unshift(part + '#' + CSS.escape(node.id)); break; } const siblings = node.parentElement ? [...node.parentElement.children].filter(s => s.localName === node.localName) : []; if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node)+1})`; parts.unshift(part); } return parts.join(' > ').slice(0, 1500); }
  function snapshot() {
    const rect = currentRect(selection); if (!rect || rect.width < 1 || rect.height < 1) throw Error('目标已移除或离开可见区域，请取消后重新选择');
    const result = { kind:selection.target ? 'element' : 'region', rect, viewport:view(), page:location.href };
    if (selection.target) { const style = getComputedStyle(selection.target); result.element = { tag:selection.target.localName, selector:selector(selection.target), text:(selection.target.innerText || '').slice(0, 1000), color:style.color, font:style.font, bounds:rawRect(selection.target), changes:selection.preview.describe() }; }
    return result;
  }
  function updateButtons() {
    const disabled = busy || !available || !!properties.querySelector('[aria-invalid="true"]') || (!text.value.trim() && !selection?.preview?.changes.size);
    root.querySelectorAll('button[type="submit"]').forEach(button => { button.disabled = disabled; });
  }
  function expandProperties(expanded) {
    properties.hidden = !expanded; foot.hidden = !expanded;
    root.querySelector('.compose button[type="submit"]').hidden = expanded;
    adjust.setAttribute('aria-expanded', String(expanded));
    text.placeholder = expanded ? '描述这些更改…' : '添加评论…';
    render();
  }
  function buildProperties() {
    properties.replaceChildren(); adjust.disabled = !selection?.target;
    if (!selection?.target) return;
    const preview = selection.preview, tag = document.createElement('div');
    tag.className = 'element-tag'; tag.textContent = `<${selection.target.localName}>`; properties.append(tag);
    let group;
    for (const [key, label, kind] of FIELDS) {
      if (key === 'padding-top' || key === 'margin-top') {
        group = document.createElement('details'); group.className = 'property-group';
        const summary = document.createElement('summary'); summary.textContent = key === 'padding-top' ? '内边距' : '外边距'; group.append(summary); properties.append(group);
      }
      const row = document.createElement('label'), caption = document.createElement('span'), value = document.createElement('span'), input = document.createElement('input');
      row.className = 'field'; caption.textContent = label; value.className = 'value';
      input.setAttribute('aria-label', label); input.dataset.property = key;
      input.type = kind === 'px' || kind === 'number' ? 'number' : 'text'; input.maxLength = key === 'text' ? 1000 : 256;
      input.value = kind === 'px' ? parseFloat(preview.before[key]) : preview.before[key].slice(0, input.maxLength);
      if (input.type === 'number') { input.step = 'any'; if (!key.startsWith('margin-')) input.min = '0'; if (key === 'opacity') input.max = '1'; if (key === 'font-weight') { input.min = '1'; input.max = '1000'; } }
      if (key === 'text' && !preview.textEditable) { input.disabled = true; input.title = '选择不含嵌套元素的文字后可修改文本'; }
      let swatch;
      if (kind === 'color') { swatch = document.createElement('span'); swatch.className = 'swatch'; swatch.style.background = input.value; value.append(swatch); }
      value.append(input);
      if (kind === 'px') { const unit = document.createElement('span'); unit.className = 'unit'; unit.textContent = 'px'; value.append(unit); }
      input.oninput = () => {
        try {
          if (busy || !available) return;
          if (input.type === 'number' && (!input.value || !input.validity.valid)) throw Error('请填写有效数值');
          preview.set(key, kind === 'px' ? input.value + 'px' : input.value);
          input.removeAttribute('aria-invalid'); error.textContent = ''; if (swatch) swatch.style.background = input.value; render();
        } catch(e) { input.setAttribute('aria-invalid', 'true'); error.textContent = e.message; }
        updateButtons();
      };
      row.append(caption, value); (group || properties).append(row);
      if (key === 'text' && !preview.textEditable) { const note = document.createElement('p'); note.className = 'field-note'; note.textContent = '含嵌套内容，请选择具体文字元素修改文本。'; properties.append(note); }
    }
  }
  function position(rect) { Object.assign(box.style, { left:rect.x+'px', top:rect.y+'px', width:rect.width+'px', height:rect.height+'px' }); box.hidden = false; }
  function render() {
    if (!active || busy) return;
    const value = selection || (hovered ? {target:hovered} : null), rect = value && currentRect(value);
    box.hidden = !rect; info.hidden = true;
    if (rect) { position(rect); if (value.target && !selection) { const style = getComputedStyle(value.target), raw = rawRect(value.target); info.textContent = `${value.target.localName}  ${Math.round(raw.width)}×${Math.round(raw.height)}\n颜色  ${style.color}\n字体  ${style.fontSize} ${style.fontFamily.slice(0, 32)}`; Object.assign(info.style, { left:Math.max(8,Math.min(rect.x,innerWidth-300))+'px', top:(rect.y>94 ? rect.y-86 : Math.min(rect.y+rect.height+8,innerHeight-90))+'px' }); info.hidden = false; } }
    editor.hidden = !selection;
    if (selection && rect) Object.assign(editor.style, { left:Math.max(8,Math.min(rect.x+rect.width+10,innerWidth-editor.offsetWidth-8))+'px', top:Math.max(8,Math.min(rect.y,innerHeight-editor.offsetHeight-8))+'px' });
    updateButtons();
    markers.replaceChildren(...records.map((record, index) => { const r = record.local && currentRect(record.local); const button = document.createElement('button'); button.className = 'marker'; button.textContent = String(index+1); button.title = record.comment; button.hidden = !r || !r.width || !r.height; if (r) Object.assign(button.style,{left:Math.min(innerWidth-24,r.x+r.width-24)+'px',top:r.y+'px'}); button.onclick = () => { send('originals', record.id); }; return button; }));
  }
  function cancel(restore = true) { if (restore) selection?.preview?.rollback(); selection = null; text.value = ''; text.style.height = ''; error.textContent = ''; properties.replaceChildren(); expandProperties(false); send('editing', false); render(); }
  const own = event => event.composedPath().includes(host);
  const block = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  document.addEventListener('pointermove', event => { if (!active || busy || own(event) || selection) return; if (down) { const r = { x:Math.min(down.x,event.clientX), y:Math.min(down.y,event.clientY), width:Math.abs(event.clientX-down.x), height:Math.abs(event.clientY-down.y) }; position(clipped(r)); info.hidden = true; } else { hovered = document.elementFromPoint(event.clientX,event.clientY); render(); } }, true);
  document.addEventListener('pointerdown', event => { if (!active || own(event) || event.button !== 0) return; block(event); if (selection || busy) return; down = { x:event.clientX,y:event.clientY,target:document.elementFromPoint(event.clientX,event.clientY), pointer:event.pointerId }; }, true);
  document.addEventListener('pointerup', event => { if (!active || own(event) || !down) return; block(event); const start = down; down = null; selection = Math.hypot(start.x-event.clientX,start.y-event.clientY)<6 ? {target:start.target,preview:new ElementPreview(start.target)} : {pageX:Math.min(start.x,event.clientX)+scrollX,pageY:Math.min(start.y,event.clientY)+scrollY,width:Math.abs(start.x-event.clientX),height:Math.abs(start.y-event.clientY)}; if (!selection.target && !selection.width) {selection=null;return;} buildProperties(); send('editing',true); render(); text.focus(); }, true);
  document.addEventListener('pointercancel', () => {down=null;render();}, true);
  document.documentElement.addEventListener('pointerleave', () => {down=null;render();});
  document.addEventListener('click', event => { if(active && !own(event)) block(event); }, true);
  document.addEventListener('keydown', event => { if (!active || busy || own(event)) return; if(event.key==='Escape'){block(event); if(selection) cancel();else send('exit');} else if(['Enter',' '].includes(event.key)) block(event); }, true);
  window.addEventListener('scroll', render, true); window.addEventListener('resize', render);
  window.addEventListener('beforeunload', event => { if(selection){event.preventDefault();event.returnValue='';} });
  root.querySelector('[data-action="cancel"]').onclick = () => { if(!busy) cancel(); };
  adjust.onclick = () => { if(!busy && selection?.target) expandProperties(properties.hidden); };
  text.oninput = () => { text.style.height = '28px'; text.style.height = Math.min(84, text.scrollHeight) + 'px'; updateButtons(); render(); };
  editor.onkeydown = event => { if (event.key === 'Escape' && !busy) { event.preventDefault(); cancel(); } else if (event.key === 'Enter' && !event.shiftKey && event.target === text && !event.isComposing) { event.preventDefault(); if (!root.querySelector('button[type="submit"]').disabled) editor.requestSubmit(); } };
  editor.onsubmit = async event => { event.preventDefault(); if(busy || !available || root.querySelector('button[type="submit"]').disabled) return; try { captureSnapshot=snapshot(); const changes=selection.preview?.describe() || []; pendingComment=[text.value.trim(),changes.length ? '元素调整：\n'+changes.map(change=>`${change.label}：${change.before} → ${change.after}`).join('\n') : ''].filter(Boolean).join('\n\n'); if(pendingComment.length>16000) throw Error('批注内容过长，请缩短评论'); busy=true; host.hidden=true; await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))); send('save',{snapshot:captureSnapshot,comment:pendingComment}); } catch(e){busy=false;host.hidden=!active;error.textContent=e.message;render();} };
  window.addEventListener('message', event => {
    const data=event.data; if(event.source!==parent || event.origin!==parentOrigin || data?.protocol!==protocol || typeof data.token!=='string') return;
    if(data.type==='hello' && (!active || token===data.token)) token=data.token;
    if(data.token!==token) return;
    const reply=(value,error)=>parent.postMessage({protocol,token,reply:data.request,value,error},parentOrigin);
    try {
      if(data.type==='hello') reply({version:1,page:location.href});
      else if(data.type==='start'){active=true;available=true;host.hidden=false;render();reply(true);}
      else if(data.type==='verify'){if(!busy || JSON.stringify(snapshot())!==JSON.stringify(captureSnapshot)) throw Error('取帧期间页面或选区已变化，评论保留，请重新保存');reply(true);}
      else if(data.type==='result'){busy=false;host.hidden=!active;if(data.value.ok){records.push({id:data.value.id,comment:pendingComment,local:selection});if(selection.preview?.changes.size)previews.push(selection.preview);cancel(false);}else{error.textContent=data.value.error;render();}}
      else if(data.type==='removed'){records=records.filter(r=>r.id!==data.value);render();}
      else if(data.type==='reload' && !selection && !busy){location.reload();}
      else if(data.type==='stop'){active=false;available=false;busy=false;host.hidden=true;down=null;selection?.preview?.rollback();for(const preview of previews.reverse())preview.rollback();previews.length=0;}
      else if(data.type==='unavailable'){available=false;busy=false;host.hidden=!active;error.textContent='共享已结束。评论已保留，请复制后取消，再重新开启批注。';render();}
    } catch(error){reply(null,error.message);}
  });
  // Explicit development opt-in. Watch only resources this page already loads
  // from its own origin; changes never reload an unfinished comment or capture.
  if(script.dataset.liveReload==='true') {
    const urls=[...new Set([location.href.split('#')[0],...Array.from(document.querySelectorAll('script[src],link[rel="stylesheet"][href],img[src]'),node=>node.src||node.href)].filter(value=>{try{return new URL(value).origin===location.origin;}catch{return false;}}))];
    const read=async()=>Promise.all(urls.map(async url=>{
      const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw Error('resource unavailable');
      const bytes=await response.arrayBuffer(),digest=await crypto.subtle.digest('SHA-256',bytes);
      return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    })).then(hashes=>hashes.join(':'));
    const watcher=new DevelopmentReload(read,()=>{if(token && !selection && !busy)send('reload-ready');});
    let timer;
    const poll=async()=>{await watcher.check();if(!watcher.closed)timer=setTimeout(poll,1200);};
    poll();window.addEventListener('pagehide',()=>{watcher.closed=true;clearTimeout(timer);},{once:true});
  }
})();
