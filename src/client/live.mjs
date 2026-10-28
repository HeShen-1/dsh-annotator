// The page must opt in; authenticate both the window and its exact local origin.
export class PageBridge {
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

export function clampToolbar(x, y, stage, bar) {
  return {x:Math.max(8,Math.min(x,stage.width-bar.width-8)),y:Math.max(8,Math.min(y,stage.height-bar.height-8))};
}

export function liveSelection(snapshot, frame) {
  const { rect, viewport, kind } = snapshot || {};
  if (!['element', 'region'].includes(kind) || !rect || !viewport || ![rect.x, rect.y, rect.width, rect.height, viewport.width, viewport.height, viewport.scrollX, viewport.scrollY].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0 || viewport.width <= 0 || viewport.height <= 0 || rect.x < 0 || rect.y < 0 || rect.x + rect.width > viewport.width + 1 || rect.y + rect.height > viewport.height + 1) throw new Error('页面选区无效，请重新选择');
  if (Math.abs(frame.width / frame.height - viewport.width / viewport.height) > .02) throw new Error('捕获区域与开发页尺寸不匹配');
  const x = Math.floor(rect.x * frame.width / viewport.width), y = Math.floor(rect.y * frame.height / viewport.height);
  const right = Math.min(frame.width, Math.ceil((rect.x + rect.width) * frame.width / viewport.width));
  const bottom = Math.min(frame.height, Math.ceil((rect.y + rect.height) * frame.height / viewport.height));
  if (right <= x || bottom <= y) throw new Error('选区没有可见像素');
  return { kind, rect: { x, y, width: right - x, height: bottom - y }, cssRect: rect, viewport, element: kind === 'element' ? snapshot.element : undefined };
}
