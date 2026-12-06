/**
 * Bot 内核
 *
 * 职责：持有适配器、管线、服务表、命令表，接收事件并驱动整条链路。
 *
 * 事件流：
 *   adapter 事件 → pipeline（中间件，可拦截）→ deliver（命令 + 插件监听器）
 */

import type { Adapter, AdapterStatus, SendTarget } from '../adapters/types.js';
import type { Logger } from '../logger.js';
import { CommandRegistry } from './commands.js';
import type {
  BotEvent,
  ContentInput,
  MessageEvent,
  NoticeEvent,
  Platform,
  RequestEvent,
  Segment,
} from './events.js';
import { toSegments } from './events.js';
import { Pipeline } from './pipeline.js';
import { ServiceRegistry } from './services.js';
import type {
  ApiAccess,
  RegisteredExtension,
  RegisteredLoginMethod,
  RegisteredPage,
  RegisteredSlot,
  UiAccess,
  UiExtension,
  UiLoginMethod,
  UiLoginOverride,
  UiPage,
  UiSession,
  UiSlot,
  UiWhen,
} from './ui.js';

/** 把旧式的角色参数统一成会话对象 */
function toSession(input: UiSession | UiAccess | undefined): UiSession {
  if (!input) return { role: 'admin' };
  return typeof input === 'string' ? { role: input } : input;
}

/** access 是 when 的简写 */
function effectiveWhen(item: { access?: UiAccess; when?: UiWhen }): UiWhen | undefined {
  if (item.when) return item.when;
  if (item.access) return { role: item.access };
  return undefined;
}

/**
 * 判断某个 UI 内容对当前会话是否可见
 *
 * 规则：
 * - `role: 'admin'` → 只有管理员可见
 * - `role: 'user'` → 普通用户与管理员都可见
 * - `userIds` → 只对这些 QQ 号可见（管理员不受限制）
 * - `excludeUserIds` → 这些 QQ 号不可见
 */
function matchesWhen(when: UiWhen | undefined, session: UiSession): boolean {
  if (!when) return true;

  if (when.role === 'admin' && session.role !== 'admin') return false;

  if (when.userIds && when.userIds.length > 0) {
    if (session.role !== 'admin') {
      if (!session.userId || !when.userIds.includes(session.userId)) return false;
    }
  }

  if (when.excludeUserIds && when.excludeUserIds.length > 0 && session.userId) {
    if (when.excludeUserIds.includes(session.userId)) return false;
  }

  return true;
}

type MessageListener = (event: MessageEvent) => unknown | Promise<unknown>;
type NoticeListener = (event: NoticeEvent) => unknown | Promise<unknown>;
type RequestListener = (event: RequestEvent) => unknown | Promise<unknown>;

/** 插件自定义接口的请求对象 */
export interface PluginApiRequest {
  method: string;
  /** 路径参数，如 /api/plugin/blacklist/delete/:id 里的 id */
  params: Record<string, string>;
  /** 查询参数 */
  query: Record<string, string>;
  /** 已解析的请求体 */
  body: unknown;
  /**
   * 当前登录身份
   *
   * - `access: 'public'` 的接口为 `null`
   * - 口令登录：`{ role: 'admin' }`
   * - QQ 号登录：`{ role: 'user', userId: '12345' }`
   *
   * @example
   * ctx.api.get('/me', async (req) => ({
   *   isQQ: req.session?.role === 'user',
   *   qq: req.session?.userId,
   * }))
   */
  session: UiSession | null;
}

export type PluginApiHandler = (req: PluginApiRequest) => unknown | Promise<unknown>;

interface PluginApiRoute {
  method: string;
  re: RegExp;
  keys: string[];
  handler: PluginApiHandler;
  access: ApiAccess;
}

interface OwnedListener<T> {
  owner: string;
  fn: T;
}

export interface BotOptions {
  logger: Logger;
  /** 命令前缀，默认 ['/', '.', '#'] */
  commandPrefixes?: string[];
}

export class Bot {
  readonly logger: Logger;
  readonly pipeline = new Pipeline();
  readonly services = new ServiceRegistry();
  readonly commands = new CommandRegistry();

  private adapters = new Map<Platform, Adapter>();
  private messageListeners: Array<OwnedListener<MessageListener>> = [];
  private noticeListeners: Array<OwnedListener<NoticeListener>> = [];
  private requestListeners: Array<OwnedListener<RequestListener>> = [];
  private uiPages = new Map<string, RegisteredPage>();
  private uiSlots: RegisteredSlot[] = [];
  private uiExtensions = new Map<string, RegisteredExtension>();
  private loginOverrides = new Map<string, UiLoginOverride>();
  private loginMethods = new Map<string, RegisteredLoginMethod>();
  private hiddenElements = new Map<string, Set<string>>();
  private pluginApis = new Map<string, PluginApiRoute[]>();
  private prefixes: string[];

  /** 统计 */
  readonly stats = {
    events: 0,
    messages: 0,
    commands: 0,
    blocked: 0,
    startedAt: Date.now(),
  };

  constructor(options: BotOptions) {
    this.logger = options.logger;
    this.prefixes = options.commandPrefixes ?? ['/', '.', '#'];
    this.pipeline.onError = (err, owner) => {
      this.logger.error(`中间件异常${owner ? ` [${owner}]` : ''}:`, (err as Error)?.message ?? err);
    };
  }

  get commandPrefixes(): readonly string[] {
    return this.prefixes;
  }

  // ---------- 适配器 ----------

  registerAdapter(adapter: Adapter): void {
    this.adapters.set(adapter.platform, adapter);
    adapter.onEvent((event) => {
      void this.dispatch(event);
    });
    adapter.onStatus((status) => this.onAdapterStatus(status));
  }

  private onAdapterStatus(status: AdapterStatus): void {
    this.logger.info(`[${status.platform}] 连接状态: ${status.connected ? '已连接' : '已断开'}`);
    this.emitStatus();
  }

  /** 状态变化订阅（WebUI 使用） */
  private statusSubscribers = new Set<() => void>();

  onStatusChange(fn: () => void): () => void {
    this.statusSubscribers.add(fn);
    return () => this.statusSubscribers.delete(fn);
  }

  private emitStatus(): void {
    for (const fn of this.statusSubscribers) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  getAdapter(platform: Platform): Adapter | undefined {
    return this.adapters.get(platform);
  }

  /** 启动所有已注册的适配器（由插件在 setup 时注册，全部插件加载完后统一启动） */
  async startAdapters(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      try {
        await adapter.start();
      } catch (err) {
        this.logger.error(`[${adapter.platform}] 适配器启动失败:`, (err as Error)?.message ?? err);
      }
    }
  }

  /** 停止所有适配器 */
  async stopAdapters(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      try {
        await adapter.stop();
      } catch {
        // ignore
      }
    }
  }

  /** 找一个已连接的适配器（用于发消息） */
  private activeAdapter(platform?: Platform): Adapter | undefined {
    if (platform) return this.adapters.get(platform);
    for (const adapter of this.adapters.values()) {
      if (adapter.connected) return adapter;
    }
    return this.adapters.values().next().value as Adapter | undefined;
  }

  // ---------- 事件分发 ----------

  async dispatch(event: BotEvent): Promise<void> {
    this.stats.events++;
    try {
      await this.pipeline.run(event, async () => {
        await this.deliver(event);
      });
    } catch (err) {
      this.logger.error('事件分发异常:', (err as Error)?.message ?? err);
    }
  }

  private async deliver(event: BotEvent): Promise<void> {
    if (event.kind === 'message') {
      this.stats.messages++;

      // 1) 命令优先：一条消息命中命令后就不再分发给普通监听器
      const matched = this.commands.match(event.plainText, this.prefixes);
      if (matched?.def.handler) {
        this.stats.commands++;
        try {
          await matched.def.handler(event, matched.args, matched.raw);
        } catch (err) {
          this.logger.error(`命令异常 [${matched.def.name}]:`, (err as Error)?.message ?? err);
        }
        return;
      }

      // 2) 普通监听器
      for (const listener of this.messageListeners) {
        try {
          await listener.fn(event);
        } catch (err) {
          this.logger.error(`消息监听异常 [${listener.owner}]:`, (err as Error)?.message ?? err);
        }
      }
      return;
    }

    if (event.kind === 'notice') {
      for (const listener of this.noticeListeners) {
        try {
          await listener.fn(event);
        } catch (err) {
          this.logger.error(`通知监听异常 [${listener.owner}]:`, (err as Error)?.message ?? err);
        }
      }
      return;
    }

    if (event.kind === 'request') {
      for (const listener of this.requestListeners) {
        try {
          await listener.fn(event);
        } catch (err) {
          this.logger.error(`请求监听异常 [${listener.owner}]:`, (err as Error)?.message ?? err);
        }
      }
    }
  }

  // ---------- 监听器注册（由 ctx 调用） ----------

  addMessageListener(owner: string, fn: MessageListener): () => void {
    const entry: OwnedListener<MessageListener> = { owner, fn };
    this.messageListeners.push(entry);
    return () => {
      const i = this.messageListeners.indexOf(entry);
      if (i >= 0) this.messageListeners.splice(i, 1);
    };
  }

  addNoticeListener(owner: string, fn: NoticeListener): () => void {
    const entry: OwnedListener<NoticeListener> = { owner, fn };
    this.noticeListeners.push(entry);
    return () => {
      const i = this.noticeListeners.indexOf(entry);
      if (i >= 0) this.noticeListeners.splice(i, 1);
    };
  }

  addRequestListener(owner: string, fn: RequestListener): () => void {
    const entry: OwnedListener<RequestListener> = { owner, fn };
    this.requestListeners.push(entry);
    return () => {
      const i = this.requestListeners.indexOf(entry);
      if (i >= 0) this.requestListeners.splice(i, 1);
    };
  }

  // ---------- 发送 ----------

  async send(target: SendTarget, content: ContentInput, platform?: Platform): Promise<void> {
    const adapter = this.activeAdapter(platform);
    if (!adapter) throw new Error('没有可用的平台连接');
    await adapter.send(target, toSegments(content));
  }

  // ---------- UI 页面 ----------

  registerUiPage(plugin: string, page: UiPage): void {
    this.uiPages.set(`${plugin}:${page.id}`, { ...page, plugin });
  }

  /** 按会话列出可见页面 */
  listUiPages(session: UiSession | UiAccess = 'admin'): RegisteredPage[] {
    const s = toSession(session);
    return [...this.uiPages.values()].filter((p) => matchesWhen(effectiveWhen(p), s));
  }

  removeUiPages(plugin: string): void {
    for (const [key, page] of this.uiPages) {
      if (page.plugin === plugin) this.uiPages.delete(key);
    }
  }

  // ---------- UI 注入（slot） ----------

  registerUiSlot(plugin: string, slot: UiSlot): void {
    this.uiSlots.push({ ...slot, plugin });
    this.uiSlots.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  listUiSlots(session: UiSession | UiAccess = 'admin'): RegisteredSlot[] {
    const s = toSession(session);
    return this.uiSlots.filter((slot) => matchesWhen(effectiveWhen(slot), s));
  }

  removeUiSlots(plugin: string): void {
    this.uiSlots = this.uiSlots.filter((s) => s.plugin !== plugin);
  }

  // ---------- 扩展页面（extension） ----------

  registerUiExtension(plugin: string, ext: UiExtension): void {
    this.uiExtensions.set(`${plugin}:${ext.id}`, { ...ext, plugin });
  }

  listUiExtensions(session: UiSession | UiAccess = 'admin'): RegisteredExtension[] {
    const s = toSession(session);
    return [...this.uiExtensions.values()].filter((e) => matchesWhen(effectiveWhen(e), s));
  }

  getUiExtension(plugin: string, id: string): RegisteredExtension | undefined {
    return this.uiExtensions.get(`${plugin}:${id}`);
  }

  removeUiExtensions(plugin: string): void {
    for (const [key, ext] of this.uiExtensions) {
      if (ext.plugin === plugin) this.uiExtensions.delete(key);
    }
  }

  // ---------- 自定义登录方式 ----------

  registerLoginMethod(plugin: string, method: UiLoginMethod): void {
    this.loginMethods.set(`${plugin}:${method.id}`, { ...method, plugin });
  }

  listLoginMethods(): RegisteredLoginMethod[] {
    return [...this.loginMethods.values()];
  }

  getLoginMethod(id: string): RegisteredLoginMethod | undefined {
    for (const method of this.loginMethods.values()) {
      if (method.id === id) return method;
    }
    return undefined;
  }

  removeLoginMethods(plugin: string): void {
    for (const [key, method] of this.loginMethods) {
      if (method.plugin === plugin) this.loginMethods.delete(key);
    }
  }

  // ---------- 登录页覆盖 ----------

  registerLoginOverride(plugin: string, override: UiLoginOverride): void {
    this.loginOverrides.set(plugin, override);
  }

  /** 合并所有插件的登录页覆盖（后注册的字段覆盖先注册的） */
  getLoginOverride(): UiLoginOverride {
    const merged: UiLoginOverride = {};
    for (const override of this.loginOverrides.values()) {
      for (const [key, value] of Object.entries(override)) {
        if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
      }
    }
    return merged;
  }

  removeLoginOverrides(plugin: string): void {
    this.loginOverrides.delete(plugin);
  }

  // ---------- 隐藏 UI 元素 ----------

  /** 插件声明要隐藏哪些 WebUI 元素 */
  hideElements(plugin: string, elements: string[]): void {
    const set = this.hiddenElements.get(plugin) ?? new Set<string>();
    for (const id of elements) set.add(id);
    this.hiddenElements.set(plugin, set);
  }

  /** 合并所有插件隐藏的元素（前端据此判断 v-if） */
  listHiddenElements(): string[] {
    const out = new Set<string>();
    for (const set of this.hiddenElements.values()) {
      for (const id of set) out.add(id);
    }
    return [...out];
  }

  removeHiddenElements(plugin: string): void {
    this.hiddenElements.delete(plugin);
  }

  // ---------- 插件自定义接口 ----------

  /**
   * 注册插件接口，最终暴露为 /api/plugin/<插件名><path>
   * @example ctx.api.get('/list', () => [{ qq: '123', reason: '刷屏' }])
   */
  registerPluginApi(
    plugin: string,
    method: string,
    apiPath: string,
    handler: PluginApiHandler,
    access: ApiAccess = 'admin',
  ): void {
    const keys: string[] = [];
    const pattern = apiPath
      .split('/')
      .filter(Boolean)
      .map((seg) => {
        if (seg.startsWith(':')) {
          keys.push(seg.slice(1));
          return '([^/]+)';
        }
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');

    const route: PluginApiRoute = {
      method: method.toUpperCase(),
      re: new RegExp(`^/${pattern}/?$`),
      keys,
      handler,
      access,
    };

    const list = this.pluginApis.get(plugin) ?? [];
    list.push(route);
    this.pluginApis.set(plugin, list);
  }

  /** 查找插件接口（pathname 为 /api/plugin/<name> 之后的部分） */
  matchPluginApi(
    plugin: string,
    method: string,
    pathname: string,
  ): { route: PluginApiRoute; params: Record<string, string> } | null {
    const list = this.pluginApis.get(plugin);
    if (!list) return null;
    const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
    for (const route of list) {
      if (route.method !== method.toUpperCase()) continue;
      const m = route.re.exec(normalized);
      if (!m) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((key, i) => {
        const value = m[i + 1];
        if (value !== undefined) params[key] = decodeURIComponent(value);
      });
      return { route, params };
    }
    return null;
  }

  removePluginApis(plugin: string): void {
    this.pluginApis.delete(plugin);
  }

  // ---------- 清理 ----------

  removePluginResources(owner: string): void {
    this.pipeline.removeByOwner(owner);
    this.services.removeByOwner(owner);
    this.commands.unregisterByOwner(owner);
    this.removeUiPages(owner);
    this.removeUiSlots(owner);
    this.removeUiExtensions(owner);
    this.removeLoginOverrides(owner);
    this.removeLoginMethods(owner);
    this.removeHiddenElements(owner);
    this.removePluginApis(owner);

    const filter = <T>(list: Array<OwnedListener<T>>): Array<OwnedListener<T>> =>
      list.filter((l) => l.owner !== owner);
    this.messageListeners = filter(this.messageListeners);
    this.noticeListeners = filter(this.noticeListeners);
    this.requestListeners = filter(this.requestListeners);
  }

  status(): Record<string, unknown> {
    return {
      uptime: Math.floor((Date.now() - this.stats.startedAt) / 1000),
      adapters: [...this.adapters.values()].map((a) => ({ platform: a.platform, connected: a.connected })),
      stats: { ...this.stats },
      middleware: this.pipeline.size,
      services: this.services.list().length,
    };
  }
}

/** 类型导出，便于插件 SDK 引用 */
export type { Segment };
