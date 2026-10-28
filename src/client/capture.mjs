/** getDisplayMedia only from an explicit click; each start owns all its resources. */
export class ScreenCapture {
  constructor(onState, media = () => navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, selfBrowserSurface: 'include', preferCurrentTab: true, surfaceSwitching: 'exclude' })) {
    this.onState = onState;
    this.media = media;
    this.epoch = 0;
    this.stream = null;
    this.state = 'stopped';
    this.pending = new Set();
  }
  publish(state) { this.state = state; this.onState(state); }
  async start(element) {
    this.stop();
    const epoch = ++this.epoch;
    this.publish('permission');
    let stream;
    try {
      if (element && !globalThis.CropTarget?.fromElement) throw new Error('此浏览器不支持网页区域捕获，请在新版 Chrome 中打开 DSH');
      stream = await this.media();
      if (epoch !== this.epoch) { stream.getTracks().forEach(t => t.stop()); return false; }
      this.stream = stream;
      this.ended = () => { if (epoch === this.epoch) this.stop(); };
      this.sourceIdentity = null;
      this.changed = () => {
        const track = stream.getVideoTracks()[0];
        if (epoch === this.epoch && this.sourceIdentity && this.sourceIdentity !== this.identity(track)) this.stop();
      };
      stream.getTracks().forEach(t => { t.addEventListener('ended', this.ended); t.addEventListener('configurationchange', this.changed); });
      if (element) {
        const track = stream.getVideoTracks()[0];
        if (track.getSettings().displaySurface !== 'browser' || typeof track.cropTo !== 'function') throw new Error('请选择 DSH 所在的浏览器标签页，不能选择窗口或整个屏幕');
        const target = await CropTarget.fromElement(element);
        if (epoch !== this.epoch) return false;
        try { await track.cropTo(target); }
        catch { throw new Error('无法取得本页区域；请重新点击批注，并共享 DSH 所在标签页'); }
        if (epoch !== this.epoch) return false;
        this.regionTarget = true;
      }
      this.publish('sharing');
      return true;
    } catch (error) {
      stream?.getTracks().forEach(t => t.stop());
      if (epoch !== this.epoch) return false;
      if (epoch === this.epoch) this.stop();
      if (error.name === 'NotAllowedError') throw new Error('未获得捕获授权，已有原件保留；需要时可重新开启');
      throw error;
    }
  }
  identity(track, dimensions = true) {
    const settings = track.getSettings();
    return JSON.stringify([track.label, settings.deviceId, settings.displaySurface, ...(dimensions ? [settings.width, settings.height] : [])]);
  }
  stop() {
    ++this.epoch;
    for (const cancel of this.pending) cancel();
    this.pending.clear();
    const stream = this.stream;
    this.stream = null;
    this.regionTarget = false;
    stream?.getTracks().forEach(track => { track.removeEventListener('ended', this.ended); track.removeEventListener('configurationchange', this.changed); track.stop(); });
    this.publish('stopped');
  }
  async frame() {
    const stream = this.stream, epoch = this.epoch;
    const track = stream?.getVideoTracks()[0];
    if (!track || this.state !== 'sharing' || track.readyState !== 'live' || track.muted) throw new Error('捕获已停止或来源暂不可用，请核对后重新取帧');
    if (typeof ImageCapture !== 'function') throw new Error('此浏览器缺少按需快照能力，请使用支持的 Chrome；不会改用旧帧');
    if (this.pending.size) throw new Error('正在取得画面，请等待本次截图完成');
    const sourceIdentity = this.identity(track), requestedAt = new Date().toISOString();
    const sourceKey = this.identity(track, false), firstRegionFrame = this.regionTarget && !this.sourceIdentity;
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error, frame) => {
        if (finished) return;
        finished = true; clearTimeout(timer); this.pending.delete(cancel);
        if (error) reject(error); else resolve(frame);
      };
      const cancel = () => finish(new Error('本次捕获已结束'));
      const timer = setTimeout(() => finish(new Error('暂时无法取得画面；请核对共享来源后重试')), 3000);
      this.pending.add(cancel);
      try {
        // A per-click snapshot also works when a static tab emits no compositor callback.
        // Never fall back to a cached video/canvas on timeout or unavailable capture.
        new ImageCapture(track).grabFrame().then(bitmap => {
          try {
            if (finished) return;
            if (epoch !== this.epoch || stream !== this.stream) throw new Error('本次捕获已结束');
            // cropTo can resolve before getSettings adopts the cropped dimensions.
            // Only the first cropped frame may settle size; source identity must stay fixed.
            if (track.readyState !== 'live' || track.muted || this.identity(track, false) !== sourceKey || (!firstRegionFrame && this.identity(track) !== sourceIdentity)) throw new Error('捕获来源已变化或暂不可用，请重新取帧');
            const settings = track.getSettings();
            if (firstRegionFrame && (bitmap.width !== settings.width || bitmap.height !== settings.height)) throw new Error('网页区域尺寸尚未稳定，请重新取帧');
            if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) throw new Error('捕获画面尺寸无效或超过 4000 万像素');
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width; canvas.height = bitmap.height;
            canvas.getContext('2d').drawImage(bitmap, 0, 0);
            this.sourceIdentity = this.identity(track);
            finish(null, { canvas, epoch, context: { frameId: crypto.randomUUID(), requestedAt,
              at: new Date().toISOString(), method: 'image-capture',
              frame: { width: canvas.width, height: canvas.height }, source: { label: track.label, settings: track.getSettings() } } });
          } catch (error) { finish(error); }
          finally { bitmap.close(); }
        }, error => finish(error || new Error('浏览器未返回可用画面，请重新取帧')));
      } catch (error) { finish(error || new Error('浏览器未返回可用画面，请重新取帧')); }
    });
  }
  async crop(frame, rect) {
    if (frame.epoch !== this.epoch || this.state !== 'sharing') throw new Error('捕获来源已经结束，请重新取帧');
    const track = this.stream.getVideoTracks()[0], settings = track.getSettings();
    if (track.muted || track.readyState !== 'live' || track.label !== frame.context.source.label || ['width','height','displaySurface'].some(k => settings[k] !== frame.context.source.settings[k])) throw new Error('捕获来源已经变化，请重新取帧并核对');
    const values = ['x', 'y', 'width', 'height'].map(k => Number(rect[k]));
    if (!values.every(Number.isInteger)) throw new Error('选区必须使用整数像素');
    const [x, y, width, height] = values;
    if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > frame.canvas.width || y + height > frame.canvas.height) throw new Error('选区超出本帧范围');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(frame.canvas, x, y, width, height, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob || frame.epoch !== this.epoch) throw new Error('截图中断，未添加批注');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (frame.epoch !== this.epoch || this.state !== 'sharing') throw new Error('捕获已经结束，未添加批注');
    const png = bytesToBase64(bytes);
    return { png, capture: { ...frame.context, rect: { x, y, width, height } } };
  }
}

/** CSS coordinates map to the exact frozen frame, including HiDPI and reversed drags. */
export function annotationSelection(start, end, box, frame) {
  if (![box.width, box.height, frame.width, frame.height].every(n => Number.isFinite(n) && n > 0) ||
      ![start.x, start.y, end.x, end.y].every(Number.isFinite)) throw new Error('无法确定选区尺寸');
  const point = p => ({ x: Math.max(0, Math.min(frame.width - 1, Math.floor(p.x * frame.width / box.width))),
    y: Math.max(0, Math.min(frame.height - 1, Math.floor(p.y * frame.height / box.height))) });
  const a = point(start), b = point(end);
  if (Math.hypot(end.x - start.x, end.y - start.y) < 6) return { kind: 'point', point: a, rect: { x: 0, y: 0, width: frame.width, height: frame.height } };
  return { kind: 'region', rect: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 } };
}

export function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

export function localPageAddress(value, ownOrigin) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || !url.port || url.username || url.password || url.origin === ownOrigin) throw new Error('仅允许带端口的本地 HTTP 开发页面；不能嵌入 DSH 自身');
  return url.href;
}
