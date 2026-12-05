/**
 * OneBot 11 适配器插件
 *
 * 从内核移出、改为插件实现。连接参数读取全局配置 ctx.system.config.onebot11
 * （在「设置」页填写），支持正向 ws 与反向 ws-reverse 两种模式。
 */

import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';

const MAX_PAYLOAD = 64 * 1024 * 1024;
const CALL_TIMEOUT = 30_000;

function parseCqString(text: string): any[] {
  const out: any[] = [];
  const re = /\[CQ:([a-zA-Z0-9_.-]+)((?:,[^\]]*)?)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    const name = m[1] ?? '';
    const params: Record<string, string> = {};
    for (const piece of (m[2] ?? '').split(',')) {
      const idx = piece.indexOf('=');
      if (idx > 0) params[piece.slice(0, idx)] = piece.slice(idx + 1);
    }
    switch (name) {
      case 'image':
        out.push({ type: 'image', ...(params['url'] ? { url: params['url'] } : {}), ...(params['file'] ? { file: params['file'] } : {}) });
        break;
      case 'at':
        out.push({ type: 'at', userId: params['qq'] ?? '' });
        break;
      case 'face':
        out.push({ type: 'face', id: params['id'] ?? '' });
        break;
      case 'reply':
        out.push({ type: 'reply', messageId: params['id'] ?? '' });
        break;
      default:
        out.push({ type: 'unknown', raw: { cq: m[0], name, params } });
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out.length ? out : [{ type: 'text', text }];
}

function toSegmentsFromOneBot(message: unknown): any[] {
  if (typeof message === 'string') return parseCqString(message);
  if (!Array.isArray(message)) return [];
  const out: any[] = [];
  for (const raw of message) {
    if (!raw || typeof raw !== 'object') continue;
    const seg = raw as { type?: string; data?: Record<string, unknown> };
    const type = seg.type ?? '';
    const data = seg.data ?? {};
    const str = (k: string): string | undefined => {
      const v = data[k];
      return v === undefined || v === null ? undefined : String(v);
    };
    switch (type) {
      case 'text':
        out.push({ type: 'text', text: str('text') ?? '' });
        break;
      case 'image':
        out.push({ type: 'image', ...(str('url') ? { url: str('url') } : {}), ...(str('file') ? { file: str('file') } : {}) });
        break;
      case 'at':
        out.push({ type: 'at', userId: str('qq') ?? '' });
        break;
      case 'face':
        out.push({ type: 'face', id: str('id') ?? '' });
        break;
      case 'reply':
        out.push({ type: 'reply', messageId: str('id') ?? '' });
        break;
      case 'record':
        out.push({ type: 'record', ...(str('url') ? { url: str('url') } : {}) });
        break;
      case 'video':
        out.push({ type: 'video', ...(str('url') ? { url: str('url') } : {}) });
        break;
      case 'file':
        out.push({ type: 'file', ...(str('url') ? { url: str('url') } : {}), ...(str('name') ? { name: str('name') } : {}) });
        break;
      case 'json':
        out.push({ type: 'json', data: data['data'] ?? data });
        break;
      default:
        out.push({ type: 'unknown', raw: seg });
    }
  }
  return out;
}

function toOneBotSegments(segments: any[]): Array<{ type: string; data: Record<string, unknown> }> {
  const out: Array<{ type: string; data: Record<string, unknown> }> = [];
  for (const seg of segments) {
    switch (seg.type) {
      case 'text':
        out.push({ type: 'text', data: { text: seg.text } });
        break;
      case 'image':
        out.push({ type: 'image', data: { ...(seg.url ? { file: seg.url } : {}), ...(seg.file ? { file: seg.file } : {}) } });
        break;
      case 'at':
        out.push({ type: 'at', data: { qq: seg.userId } });
        break;
      case 'face':
        out.push({ type: 'face', data: { id: seg.id } });
        break;
      case 'reply':
        out.push({ type: 'reply', data: { id: seg.messageId } });
        break;
      case 'record':
        out.push({ type: 'record', data: { ...(seg.url ? { file: seg.url } : {}) } });
        break;
      case 'video':
        out.push({ type: 'video', data: { ...(seg.url ? { file: seg.url } : {}) } });
        break;
      case 'file':
        out.push({ type: 'file', data: { ...(seg.url ? { file: seg.url } : {}) } });
        break;
      case 'json':
        out.push({ type: 'json', data: { data: JSON.stringify(seg.data) } });
        break;
      default:
        break;
    }
  }
  return out;
}

class OneBot11Adapter {
  platform = 'onebot11';
  private config: any;
  private logger: any;
  private emitter = new EventEmitter();
  private ws: any = null;
  private wss: any = null;
  private sockets = new Set<any>();
  private pending = new Map<string, any>();
  private echoSeq = 0;
  private heartbeatTimer: any = null;
  private reconnectTimer: any = null;
  private reconnectDelay: number;
  private closedByUser = false;
  private _connected = false;
  selfId = '';

  constructor(config: any, logger: any) {
    this.config = config;
    this.logger = logger;
    this.reconnectDelay = config.reconnectDelay;
    this.emitter.setMaxListeners(50);
  }

  get connected(): boolean {
    return this._connected;
  }

  onEvent(fn: (event: any) => void): void {
    this.emitter.on('event', fn);
  }

  onStatus(fn: (s: any) => void): void {
    this.emitter.on('status', fn);
  }

  async start(): Promise<void> {
    this.closedByUser = false;
    if (this.config.mode === 'ws-reverse') await this.startReverse();
    else this.startForward();
  }

  async stop(): Promise<void> {
    this.closedByUser = true;
    this.clearTimers();
    if (this.wss) {
      try {
        this.wss.close();
      } catch {
        /* ignore */
      }
      this.wss = null;
    }
    for (const s of this.sockets) {
      try {
        s.close(1000, 'shutdown');
      } catch {
        /* ignore */
      }
    }
    this.sockets.clear();
    if (this.ws) {
      try {
        this.ws.close(1000, 'shutdown');
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this.rejectAll(new Error('连接已关闭'));
    this.setConnected(false);
  }

  /**
   * 热更新连接参数：只在参数真的变化时重连，不重载插件
   */
  reconfigure(config: any): void {
    const changed =
      config.mode !== this.config.mode ||
      config.url !== this.config.url ||
      config.token !== this.config.token ||
      config.port !== this.config.port ||
      config.path !== this.config.path;

    this.config = config;

    if (!changed && this._connected) return;

    this.logger.info('适配器连接参数已变化，正在重连...');

    // 断开旧连接（不视为用户主动关闭）
    this.clearTimers();
    this.closedByUser = true;
    if (this.ws) {
      try {
        this.ws.close(1000, 'reconfigure');
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    if (this.wss) {
      try {
        this.wss.close();
      } catch {
        /* ignore */
      }
      this.wss = null;
    }
    for (const socket of this.sockets) {
      try {
        socket.close(1000, 'reconfigure');
      } catch {
        /* ignore */
      }
    }
    this.sockets.clear();
    this.rejectAll(new Error('连接参数已更新'));
    this.setConnected(false);

    // 重新启动
    this.closedByUser = false;
    this.reconnectDelay = this.config.reconnectDelay;
    void this.start().catch((err: Error) => this.logger.error('适配器重连失败:', err.message));
  }

  private startForward(): void {
    if (this._connected) return;
    this.logger.info(`正在连接 ${this.config.url} ...`);
    let ws: any;
    try {
      ws = new WebSocket(this.config.url, {
        headers: this.authHeaders(),
        maxPayload: MAX_PAYLOAD,
        perMessageDeflate: false,
      });
    } catch (err) {
      this.logger.error('WebSocket 创建失败:', (err as Error).message);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.on('open', () => {
      this.logger.info('已连接到 OneBot 实现');
      this.reconnectDelay = this.config.reconnectDelay;
      this.setConnected(true);
      this.startHeartbeat();
    });
    ws.on('message', (data: any) => this.handleRaw(data));
    ws.on('error', (err: Error) => this.logger.warn('WebSocket 错误:', err.message));
    ws.on('close', (code: number) => {
      if (this.ws === ws) this.ws = null;
      this.rejectAll(new Error('连接已断开'));
      this.setConnected(false);
      if (!this.closedByUser) {
        this.logger.warn(`连接断开 (code=${code})，准备重连...`);
        this.scheduleReconnect();
      }
    });
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.config.token) headers['Authorization'] = `Bearer ${this.config.token}`;
    return headers;
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) this.startForward();
    }, this.reconnectDelay);
    this.reconnectTimer.unref?.();
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, 30_000);
  }

  private async startReverse(): Promise<void> {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({
        port: this.config.port,
        host: '0.0.0.0',
        path: this.config.path,
      });
      this.wss = wss;
      wss.on('listening', () => {
        this.logger.info(`反向 WS 监听: ws://0.0.0.0:${this.config.port}${this.config.path}（等待对方连接）`);
        resolve();
      });
      wss.on('error', (err: Error) => {
        this.logger.error('反向 WS 服务端错误:', err.message);
        this.emitter.emit('status', { connected: false, platform: this.platform, error: err.message });
        reject(err);
      });
      wss.on('connection', (ws: any, req: any) => {
        if (!this.checkAuth(req.headers['authorization'] ?? '', req.url ?? '')) {
          this.logger.warn('拒绝连接：token 无效');
          ws.close(4001, 'token invalid');
          return;
        }
        this.sockets.add(ws);
        this.logger.info('对方已连接（反向 WS）');
        this.setConnected(true);
        ws.on('message', (data: any) => this.handleRaw(data));
        ws.on('close', () => {
          this.sockets.delete(ws);
          if (this.sockets.size === 0) {
            this.logger.warn('对方已断开，等待重连...');
            this.setConnected(false);
            this.rejectAll(new Error('连接已断开'));
          }
        });
        ws.on('error', (err: Error) => this.logger.warn('反向连接错误:', err.message));
      });
    });
  }

  private checkAuth(auth: string, url: string): boolean {
    const token = this.config.token;
    if (!token) return true;
    if (auth === `Bearer ${token}`) return true;
    try {
      const u = new URL(url, 'http://127.0.0.1');
      return u.searchParams.get('access_token') === token;
    } catch {
      return false;
    }
  }

  private handleRaw(data: any): void {
    let msg: any;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : data.toString('utf8'));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    const echo = msg.echo;
    if (echo !== undefined) {
      const pending = this.pending.get(String(echo));
      if (pending) {
        this.pending.delete(String(echo));
        clearTimeout(pending.timer);
        const status = msg.status;
        const retcode = msg.retcode;
        if (status === 'ok' || retcode === 0 || retcode === undefined) pending.resolve(msg.data);
        else pending.reject(new Error(`API 调用失败 [${pending.action}]: ${JSON.stringify(msg).slice(0, 300)}`));
        return;
      }
    }

    const event = this.normalizeEvent(msg);
    if (event) {
      if (event.kind === 'message' && event.selfId && !this.selfId) this.selfId = event.selfId;
      this.emitter.emit('event', event);
    }
  }

  private normalizeEvent(raw: any): any {
    const postType = raw.post_type;
    const selfId = String(raw.self_id ?? this.selfId ?? '');
    const time = Number(raw.time ?? Date.now()) > 1e12 ? Number(raw.time) : Number(raw.time ?? 0) * 1000;

    if (postType === 'message') {
      const messageType = raw.message_type === 'group' ? 'group' : 'private';
      const groupId = raw.group_id !== undefined ? String(raw.group_id) : undefined;
      const userId = String(raw.user_id ?? '');
      const messageId = raw.message_id !== undefined ? String(raw.message_id) : undefined;
      const segments = toSegmentsFromOneBot(raw.message ?? raw.raw_message);
      const senderRaw = raw.sender ?? {};
      const target =
        messageType === 'group' && groupId
          ? { chatType: 'group', groupId }
          : { chatType: 'private', userId };
      return {
        kind: 'message',
        platform: this.platform,
        chatType: messageType,
        time,
        selfId,
        userId,
        ...(groupId !== undefined ? { groupId } : {}),
        ...(messageId !== undefined ? { messageId } : {}),
        segments,
        plainText: segments.map((s: any) => (s.type === 'text' ? s.text : '')).join('').trim(),
        sender: {
          ...(typeof senderRaw.card === 'string' && senderRaw.card
            ? { name: senderRaw.card }
            : typeof senderRaw.nickname === 'string'
              ? { name: senderRaw.nickname }
              : {}),
          ...(typeof senderRaw.role === 'string' ? { role: senderRaw.role } : {}),
          raw: senderRaw,
        },
        raw,
        reply: (content: any) => this.send(target, Array.isArray(content) ? content : typeof content === 'string' ? [{ type: 'text', text: content }] : [content], messageId),
        send: (content: any) => this.send(target, Array.isArray(content) ? content : typeof content === 'string' ? [{ type: 'text', text: content }] : [content]),
      };
    }

    if (postType === 'notice') {
      return {
        kind: 'notice',
        platform: this.platform,
        time,
        selfId,
        noticeType: String(raw.notice_type ?? ''),
        ...(raw.user_id !== undefined ? { userId: String(raw.user_id) } : {}),
        ...(raw.group_id !== undefined ? { groupId: String(raw.group_id) } : {}),
        raw,
      };
    }

    if (postType === 'request') {
      const flag = raw.flag;
      const requestType = String(raw.request_type ?? '');
      return {
        kind: 'request',
        platform: this.platform,
        time,
        selfId,
        requestType,
        ...(raw.user_id !== undefined ? { userId: String(raw.user_id) } : {}),
        ...(raw.group_id !== undefined ? { groupId: String(raw.group_id) } : {}),
        ...(typeof raw.comment === 'string' ? { comment: raw.comment } : {}),
        approve: async (ok: boolean) => {
          const action = requestType === 'group' ? 'set_group_add_request' : 'set_friend_add_request';
          await this.call(action, { flag, approve: ok });
        },
        raw,
      };
    }

    if (postType === 'meta_event') {
      const metaType = raw.meta_event_type;
      if (metaType === 'lifecycle' || metaType === 'heartbeat') {
        return {
          kind: 'meta',
          platform: this.platform,
          time,
          metaType: metaType === 'lifecycle' ? 'connect' : 'heartbeat',
          raw,
        };
      }
    }

    return null;
  }

  async send(target: any, segments: any[], replyTo?: string): Promise<string | undefined> {
    const message = toOneBotSegments(segments);
    if (replyTo && !message.some((s) => s.type === 'reply')) {
      message.unshift({ type: 'reply', data: { id: replyTo } });
    }
    const action = target.chatType === 'group' ? 'send_group_msg' : 'send_private_msg';
    const params =
      target.chatType === 'group'
        ? { group_id: target.groupId, message }
        : { user_id: target.userId, message };
    const data: any = await this.call(action, params);
    if (data && typeof data === 'object' && 'message_id' in data) return String(data.message_id);
    return undefined;
  }

  call(action: string, params: Record<string, unknown>): Promise<unknown> {
    const socket = this.activeSocket();
    if (!socket) return Promise.reject(new Error(`未连接，无法执行 ${action}`));
    const echo = String(++this.echoSeq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(echo);
        reject(new Error(`API 调用超时: ${action}`));
      }, CALL_TIMEOUT);
      timer.unref?.();
      this.pending.set(echo, { resolve, reject, timer, action });
      try {
        socket.send(JSON.stringify({ action, params, echo }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(echo);
        reject(err as Error);
      }
    });
  }

  private activeSocket(): any {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return this.ws;
    for (const s of this.sockets) {
      if (s.readyState === WebSocket.OPEN) return s;
    }
    return null;
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    const hb = this.config.heartbeat;
    if (!hb) return;
    this.heartbeatTimer = setInterval(() => {
      this.call('get_status', {}).catch(() => {
        this.logger.warn('心跳超时，主动断开重连');
        try {
          this.ws?.close();
        } catch {
          /* ignore */
        }
      });
    }, hb);
    this.heartbeatTimer.unref?.();
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private rejectAll(err: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private setConnected(value: boolean): void {
    if (this._connected === value) return;
    this._connected = value;
    this.emitter.emit('status', { connected: value, platform: this.platform });
  }
}

export default {
  name: 'adapter-onebot11',
  version: '1.0.0',
  description: 'OneBot 11 适配器（连接 SnowLuma / NapCat / Lagrange）',
  author: 'CirnoBot',
  tags: ['适配器', 'OneBot', 'QQ'],

  /** 连接配置属于这个插件自己（在「插件 → 配置」里修改） */
  config: {
    enabled: true,
    mode: 'ws',
    url: 'ws://127.0.0.1:3001/',
    token: '',
    port: 8090,
    path: '/ws',
    heartbeat: 30000,
    reconnectDelay: 3000,
  },

  /** 配置项的展示方式 */
  configUi: {
    enabled: { type: 'switch', label: '启用适配器' },
    mode: {
      type: 'select',
      label: '连接模式',
      options: [
        { label: '正向 WS（我们连接 SnowLuma）', value: 'ws' },
        { label: '反向 WS（SnowLuma 连接我们）', value: 'ws-reverse' },
      ],
    },
    url: { type: 'text', label: 'WebSocket 地址', placeholder: 'ws://127.0.0.1:3001/' },
    token: { type: 'password', label: '访问令牌 Token' },
    port: { type: 'number', label: '反向监听端口' },
    path: { type: 'text', label: '反向监听路径' },
    heartbeat: { type: 'number', label: '心跳间隔（毫秒，0=关闭）' },
    reconnectDelay: { type: 'number', label: '重连延迟（毫秒）' },
  },

  async setup(ctx: any) {
    const readConfig = (source: any) => ({
      mode: source.mode === 'ws-reverse' ? 'ws-reverse' : 'ws',
      url: String(source.url ?? ''),
      token: String(source.token ?? ''),
      port: Number(source.port ?? 8090),
      path: String(source.path ?? '/ws'),
      heartbeat: Number(source.heartbeat ?? 30000),
      reconnectDelay: Number(source.reconnectDelay ?? 3000),
    });

    if (ctx.config.enabled === false) {
      ctx.logger.info('适配器已禁用（在插件配置中开启）');
      return;
    }

    // 首次启用：把旧版全局 onebot11 配置迁移到插件配置
    try {
      if (!fs.existsSync(ctx.configPath)) {
        const legacy = ctx.system.config.onebot11;
        if (legacy && typeof legacy.url === 'string' && legacy.url) {
          await ctx.saveConfig({ ...legacy, enabled: true });
          ctx.logger.info('已从旧版全局配置迁移 OneBot 连接参数');
        }
      }
    } catch {
      // 迁移失败不阻塞
    }

    const config = readConfig(ctx.config);
    const adapter = new OneBot11Adapter(config, ctx.logger);
    ctx.adapter.register(adapter);

    // 热更新：保存配置时只更新连接参数并重连，不重载插件
    ctx.onConfigChange((next: any) => {
      if (next.enabled === false) {
        void adapter.stop();
        return;
      }
      adapter.reconfigure(readConfig(next));
    });

    // 提供能力给其它插件：直接调用 OneBot action
    ctx.provide('onebot11.call', (action: string, params: Record<string, unknown>) =>
      adapter.call(action, params),
    );

    const target = config.mode === 'ws' ? config.url : `0.0.0.0:${config.port}${config.path}`;
    ctx.logger.info(`OneBot 11 适配器已注册（${config.mode} → ${target}）`);
  },
};
