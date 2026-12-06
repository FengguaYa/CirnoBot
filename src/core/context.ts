/**
 * 插件上下文 ctx —— 插件与框架之间唯一的接口
 *
 * 设计目标：让「读一遍类型定义」就足以写出正确的插件。
 * 所有注册的资源都会被框架自动记账，插件卸载/重载时统一回收。
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Adapter } from '../adapters/types.js';
import type { AuthService } from '../auth.js';
import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import type { Bot, PluginApiHandler } from './bot.js';
import { type CommandBuilder, CommandBuilder as Builder } from './commands.js';
import type {
  ContentInput,
  MessageEvent,
  NoticeEvent,
  RequestEvent,
} from './events.js';
import type { DisposableStack } from './lifecycle.js';
import type { Middleware, MiddlewareOptions } from './pipeline.js';
import type { ApiAccess, UiAccess, UiBlock, UiElementId, UiExtension, UiLoginMethod, UiLoginOverride, UiPage, UiSlotName, UiWhen } from './ui.js';

export interface PluginPaths {
  /** 插件配置/数据目录：config/plugins/<插件名> */
  dataPath: string;
  /** 插件配置文件：config/plugins/<插件名>/config.json */
  configPath: string;
  /** 插件源码目录：plugins/<插件名> */
  pluginPath: string;
}

export interface PluginContext {
  /** 插件名（目录名） */
  readonly name: string;
  /** 插件版本 */
  readonly version: string;
  /** 插件描述 */
  readonly description: string;

  /**
   * 插件配置（来自 config/plugins/<name>/config.json，已与默认值合并）
   * @example const groups = ctx.config.blacklistGroups as string[]
   */
  readonly config: Record<string, unknown>;

  /** 带插件名前缀的日志器 */
  readonly logger: Logger;

  // ---------- 事件 ----------

  /**
   * 监听消息事件（最常用）
   * @example ctx.onMessage(async (event) => {
   *   if (event.plainText === '你好') await event.reply('你好呀')
   * })
   */
  onMessage(fn: (event: MessageEvent) => unknown | Promise<unknown>): void;

  /** 监听通知事件（入群/退群/戳一戳等） */
  onNotice(fn: (event: NoticeEvent) => unknown | Promise<unknown>): void;

  /** 监听请求事件（加好友/加群） */
  onRequest(fn: (event: RequestEvent) => unknown | Promise<unknown>): void;

  /**
   * 注册中间件 —— 「截获消息」就靠它
   *
   * 规则：调用 next() 放行；不调用 next() 表示拦截，后续插件收不到。
   *
   * @example 黑名单拦截
   * ctx.middleware(async (event, next) => {
   *   if (event.kind !== 'message') return next()
   *   if (isBlocked(event.userId)) return          // 拦截
   *   return next()                                 // 放行
   * }, { priority: 0 })                             // 数字越小越先执行
   */
  middleware(fn: Middleware, options?: Omit<MiddlewareOptions, 'owner'>): void;

  /**
   * 注册命令
   * @example
   * ctx.command('jrrp', '今日人品')
   *   .usage('jrrp')
   *   .action(async (event) => {
   *     await event.reply(`人品值：${Math.floor(Math.random() * 100)}`)
   *   })
   */
  command(name: string, description: string): CommandBuilder;

  // ---------- 服务（插件间调用） ----------

  /**
   * 提供一个服务给其它插件使用
   * @example ctx.provide('blacklist', { isBlocked, add, remove })
   */
  provide(name: string, impl: unknown, version?: string): void;

  /**
   * 获取其它插件提供的服务（返回 undefined 表示对方未启用）
   * @example
   * const bl = ctx.use<{ isBlocked: (qq: string) => boolean }>('blacklist')
   * if (bl?.isBlocked('123')) ...
   */
  use<T = unknown>(name: string): T | undefined;

  // ---------- 发送 ----------

  /** 回复某条消息（带引用） */
  reply(event: MessageEvent, content: ContentInput): Promise<void>;

  /** 发到指定群 */
  sendGroup(groupId: string, content: ContentInput): Promise<void>;

  /** 发到指定私聊 */
  sendPrivate(userId: string, content: ContentInput): Promise<void>;

  /** 调用当前平台的原生 API（进阶用法） */
  call(action: string, params?: Record<string, unknown>): Promise<unknown>;

  // ---------- 插件 UI ----------

  /**
   * 插件 UI —— 三种扩展方式，含义不同：
   *   - page      声明式页面（框架渲染，风格统一）
   *   - extension 扩展页面（插件自带整页 HTML，iframe 承载）
   *   - slot      注入到 WebUI 既有位置（登录页 / 顶栏 / 侧栏）
   */
  readonly ui: {
    page(page: UiPage): void;
    /** 把内容注入到既有位置，例如登录页下方放「用 QQ 登录」入口 */
    slot(
      name: UiSlotName,
      content: UiBlock,
      options?: { order?: number; access?: UiAccess; when?: UiWhen },
    ): void;
    /** 注册扩展页面（整页 HTML，或 dir 指向插件自己的静态 WebUI） */
    extension(ext: UiExtension): void;
    /**
     * 注册自定义登录方式（登录页会出现对应入口）
     *
     * 与 slot 的区别：slot 只能「展示」，loginMethod 能真正完成登录
     * —— 前端会保存返回的 token 并进入主界面。
     *
     * @example
     * ctx.ui.loginMethod({
     *   id: 'qq',
     *   label: '用 QQ 号登录',
     *   fields: [{ key: 'qq', label: 'QQ 号', type: 'text', required: true }],
     *   async handle({ qq }) {
     *     if (!(await isFriend(qq))) throw new Error('请先添加机器人为好友')
     *     return { token: ctx.auth.createUserSession(qq).token }
     *   },
     * })
     */
    loginMethod(method: UiLoginMethod): void;
    /**
     * 修改登录页内容（覆盖品牌名、副标题、logo、提示语、页脚）
     * 与 slot 的区别：slot 是「往里加」，login 是「改现有内容」。
     */
    login(override: UiLoginOverride): void;
    /**
     * 让 WebUI 的某个元素消失
     * @example ctx.ui.hide('login.footer')
     * @example ctx.ui.hide(['layout.header.github', 'layout.header.theme'])
     */
    hide(elements: UiElementId | UiElementId[]): void;
  };

  /**
   * 注册插件自己的 HTTP 接口，供插件 UI 页面取数/提交
   *
   * 最终路径：/api/plugin/<插件名><path>
   * 鉴权由框架统一处理，插件不需要自己校验 token。
   *
   * @example
   * ctx.api.get('/list', async () => {
   *   return [{ qq: '123', reason: '刷屏' }]
   * })
   *
   * ctx.api.post('/add', async (req) => {
   *   const body = req.body as { qq: string; reason?: string }
   *   await addToBlacklist(body.qq, body.reason)
   *   return { ok: true }
   * })
   */
  readonly api: {
    get(path: string, handler: PluginApiHandler, options?: { access?: ApiAccess }): void;
    post(path: string, handler: PluginApiHandler, options?: { access?: ApiAccess }): void;
    put(path: string, handler: PluginApiHandler, options?: { access?: ApiAccess }): void;
    delete(path: string, handler: PluginApiHandler, options?: { access?: ApiAccess }): void;
  };

  /**
   * 认证能力 —— 插件可以据此实现自定义登录方式（如 QQ 号登录）
   *
   * @example
   * // 插件自己校验验证码后，为用户创建会话
   * ctx.api.post('/login', async (req) => {
   *   const { qq, code } = req.body
   *   if (!verify(code)) throw new Error('验证码错误')
   *   const session = ctx.auth.createUserSession(qq)
   *   return { token: session.token }
   * }, { access: 'public' })
   */
  readonly auth: {
    createUserSession(qq: string, name?: string): { token: string; expiresAt: number };
  };

  /**
   * 注册平台适配器 —— 适配器本身也是插件
   * @example
   * ctx.adapter.register({ platform: 'onebot11', start, stop, send, call, onEvent, onStatus })
   */
  readonly adapter: {
    register(adapter: Adapter): void;
  };

  /** 只读的系统配置（全局配置，不是插件自己的配置） */
  readonly system: {
    readonly config: Config;
  };

  // ---------- 资源生命周期 ----------

  /**
   * 注册一个资源，返回清理函数（卸载时自动执行）
   * @example ctx.effect(() => {
   *   const timer = setInterval(tick, 1000)
   *   return () => clearInterval(timer)
   * })
   */
  effect(fn: () => void | (() => void | Promise<void>)): void;

  /** 注册定时器（卸载时自动清理） */
  setInterval(fn: () => unknown, ms: number): void;

  /** 注册一次性定时器（卸载时自动清理） */
  setTimeout(fn: () => unknown, ms: number): void;

  /** 注册卸载钩子 */
  onDispose(fn: () => void | Promise<void>): void;

  // ---------- 持久化 ----------

  /** 插件数据目录（config/plugins/<name>） */
  readonly dataPath: string;
  /** 插件配置文件路径 */
  readonly configPath: string;

  /**
   * 保存配置（增量合并，写回配置文件）
   * @example await ctx.saveConfig({ groups: ['123'] })
   */
  saveConfig(patch: Record<string, unknown>): Promise<Record<string, unknown>>;

  /**
   * 监听配置变更（热更新）
   *
   * 保存配置时触发，**不会重载插件**：
   * 连接不会断、运行时状态不会丢，只有你自己决定要做什么。
   *
   * @example
   * ctx.onConfigChange((next) => {
   *   if (next.enabled !== undefined) applyEnabled(Boolean(next.enabled))
   * })
   */
  onConfigChange(fn: (config: Record<string, unknown>) => void): void;

  /** 内部：宿主在配置变更后调用，插件不应直接使用 */
  _applyConfig?(next: Record<string, unknown>): void;
}

export interface CreateContextOptions {
  bot: Bot;
  name: string;
  version: string;
  description: string;
  config: Record<string, unknown>;
  logger: Logger;
  stack: DisposableStack;
  paths: PluginPaths;
  /** 全局系统配置（只读） */
  systemConfig: Config;
  /** 认证服务（用于插件实现自定义登录） */
  authService: AuthService | null;
}

export function createPluginContext(options: CreateContextOptions): PluginContext {
  const { bot, name, version, description, logger, stack, paths } = options;
  let config = { ...options.config };
  /** 配置热更新回调（保存配置时触发，不需要重载插件） */
  const configListeners: Array<(cfg: Record<string, unknown>) => void> = [];
  const ctx: PluginContext = {
    name,
    version,
    description,
    get config() {
      return config;
    },
    logger,
    dataPath: paths.dataPath,
    configPath: paths.configPath,

    // ---------- 事件 ----------
    onMessage(fn) {
      stack.add(bot.addMessageListener(name, fn));
    },
    onNotice(fn) {
      stack.add(bot.addNoticeListener(name, fn));
    },
    onRequest(fn) {
      stack.add(bot.addRequestListener(name, fn));
    },
    middleware(fn, opts) {
      const remove = bot.pipeline.use(fn, { ...opts, owner: name });
      stack.add(remove);
    },
    command(cmdName, description2) {
      return new Builder(cmdName, description2, name, (def) => {
        bot.commands.register(def);
      });
    },

    // ---------- 服务 ----------
    provide(serviceName, impl, serviceVersion) {
      bot.services.provide(serviceName, impl, name, serviceVersion ?? '1.0.0');
    },
    use<T>(serviceName: string) {
      return bot.services.use<T>(serviceName);
    },

    // ---------- 发送 ----------
    async reply(event, content) {
      await event.reply(content);
    },
    async sendGroup(groupId, content) {
      await bot.send({ chatType: 'group', groupId }, content);
    },
    async sendPrivate(userId, content) {
      await bot.send({ chatType: 'private', userId }, content);
    },
    async call(action, params = {}) {
      const adapter = bot.getAdapter('onebot11');
      if (!adapter) throw new Error('没有可用的平台连接');
      return adapter.call(action, params);
    },

    // ---------- UI ----------
    ui: {
      page(page) {
        bot.registerUiPage(name, page);
      },
      slot(slotName, content, slotOptions) {
        bot.registerUiSlot(name, {
          name: slotName,
          content,
          ...(slotOptions?.order !== undefined ? { order: slotOptions.order } : {}),
          ...(slotOptions?.access ? { access: slotOptions.access } : {}),
          ...(slotOptions?.when ? { when: slotOptions.when } : {}),
        });
      },
      extension(ext) {
        bot.registerUiExtension(name, ext);
      },
      loginMethod(method) {
        bot.registerLoginMethod(name, method);
      },
      login(override) {
        bot.registerLoginOverride(name, override);
      },
      hide(elements) {
        const ids = Array.isArray(elements) ? elements : [elements];
        bot.hideElements(name, ids);
      },
    },

    // ---------- 插件接口 ----------
    api: {
      get(apiPath, handler, apiOptions) {
        bot.registerPluginApi(name, 'GET', apiPath, handler, apiOptions?.access ?? 'admin');
      },
      post(apiPath, handler, apiOptions) {
        bot.registerPluginApi(name, 'POST', apiPath, handler, apiOptions?.access ?? 'admin');
      },
      put(apiPath, handler, apiOptions) {
        bot.registerPluginApi(name, 'PUT', apiPath, handler, apiOptions?.access ?? 'admin');
      },
      delete(apiPath, handler, apiOptions) {
        bot.registerPluginApi(name, 'DELETE', apiPath, handler, apiOptions?.access ?? 'admin');
      },
    },

    // ---------- 适配器 ----------
    adapter: {
      register(adapter) {
        bot.registerAdapter(adapter);
      },
    },

    // ---------- 认证 ----------
    auth: {
      createUserSession(qq, name) {
        if (!options.authService) throw new Error('认证服务不可用');
        const session = options.authService.createUserSession(qq, name);
        return { token: session.token, expiresAt: session.expiresAt };
      },
    },

    // ---------- 系统配置 ----------
    system: {
      get config() {
        return options.systemConfig;
      },
    },

    // ---------- 生命周期 ----------
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === 'function') stack.add(cleanup);
    },
    setInterval(fn, ms) {
      const timer = setInterval(() => {
        try {
          void fn();
        } catch (err) {
          logger.error('定时器异常:', (err as Error)?.message ?? err);
        }
      }, ms);
      timer.unref?.();
      stack.add(() => clearInterval(timer));
    },
    setTimeout(fn, ms) {
      const timer = setTimeout(() => {
        try {
          void fn();
        } catch (err) {
          logger.error('定时器异常:', (err as Error)?.message ?? err);
        }
      }, ms);
      timer.unref?.();
      stack.add(() => clearTimeout(timer));
    },
    onDispose(fn) {
      stack.add(fn);
    },

    // ---------- 持久化 ----------
    async saveConfig(patch) {
      config = { ...config, ...patch };
      fs.mkdirSync(path.dirname(paths.configPath), { recursive: true });
      fs.writeFileSync(paths.configPath, JSON.stringify(config, null, 2), 'utf8');
      return config;
    },
    onConfigChange(fn) {
      configListeners.push(fn);
      stack.add(() => {
        const index = configListeners.indexOf(fn);
        if (index >= 0) configListeners.splice(index, 1);
      });
    },
    /** 内部：宿主保存配置后调用，更新 ctx.config 并通知插件（不重载） */
    _applyConfig(next) {
      config = { ...next };
      for (const fn of configListeners) {
        try {
          fn(config);
        } catch (err) {
          logger.error('配置变更回调异常:', (err as Error)?.message ?? err);
        }
      }
    },
  };

  return ctx;
}
