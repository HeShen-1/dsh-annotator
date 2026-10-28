const h = React.createElement;
const { useState, useEffect, useRef, useSyncExternalStore } = React;
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'workspaces'];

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

export function apply(ctx) {
  const lifetime = new AbortController(), captures = new Set();
  const composer = new AnnotationComposer(ctx, lifetime.signal);
  ctx.effect(() => ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({name:'conversation.input.overlay',id:'dsh-annotator-cards',order:8}, props => h(AnnotationCardsSlot,{...props,composer}))), 'annotator: composer cards');
  ctx.effect(() => () => { lifetime.abort(); captures.forEach(capture => capture.stop()); captures.clear(); }, 'annotator: stop own capture and callbacks');
  ctx.effect(() => ctx.sidebarRightTabs.register({ id: 'dsh-annotator', kind: 'dsh-annotator', title: () => '页面批注', guide: [{ id: 'annotate', title: () => '页面批注', description: () => '网页点选、区域评论与原件保存', order: 60 }] }), 'annotator: own right sidebar entry');
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-annotator' }, props => h(AnnotationPanel, { ...props, ctx, lifetime: lifetime.signal, captures, composer }))), 'annotator: own tab body');
}
