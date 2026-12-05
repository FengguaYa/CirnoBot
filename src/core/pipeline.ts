/**
 * 中间件管线 —— 「截获消息」的架构基础
 *
 * 模型：事件从管线头部进入，中间件按 priority 依次处理。
 *   - 调用 next()  → 放行到下一环（最终到达插件监听器/命令）
 *   - 不调用 next() → 事件在这里被「拦截」，后续所有插件永远收不到
 *
 * 这与旧版「EventEmitter 平级广播」的本质区别：
 * 广播模型下，任何插件都无法阻止其它插件收到事件；管线模型下，拦截是框架级保证。
 *
 * 规则只有三条：
 *   1. priority 数字越小越先执行（默认 100）
 *   2. 调用 next() 表示放行
 *   3. 不调用 next() 表示拦截
 *
 * @example 黑名单插件
 * ctx.middleware(async (event, next) => {
 *   if (await isBlocked(event)) return   // 不调 next = 拦截
 *   return next()
 * }, { priority: 0 })                    // 抢在所有插件前面
 */

import type { BotEvent } from './events.js';

export type Next = () => Promise<void>;

export type Middleware = (event: BotEvent, next: Next) => unknown | Promise<void | unknown>;

export interface MiddlewareOptions {
  /** 优先级：数字小的先执行，默认 100 */
  priority?: number;
  /** 归属插件（用于卸载时按插件清理） */
  owner?: string;
  /** 只处理满足条件的事件；返回 false 时跳过该中间件（不产生拦截） */
  filter?: (event: BotEvent) => boolean;
}

interface Entry {
  fn: Middleware;
  priority: number;
  owner: string;
  filter?: (event: BotEvent) => boolean;
  seq: number;
}

export class Pipeline {
  private entries: Entry[] = [];
  private seq = 0;
  /** 中间件异常的兜底上报，避免一个插件把整条管线打挂 */
  onError: (err: unknown, owner: string) => void = () => undefined;

  /**
   * 注册中间件
   * @returns 取消注册的函数（插件卸载时宿主会自动调用，通常不用手动管）
   */
  use(fn: Middleware, options: MiddlewareOptions = {}): () => void {
    const entry: Entry = {
      fn,
      priority: options.priority ?? 100,
      owner: options.owner ?? '',
      seq: this.seq++,
    };
    if (options.filter) entry.filter = options.filter;

    this.entries.push(entry);
    this.sort();

    return () => {
      const i = this.entries.indexOf(entry);
      if (i >= 0) this.entries.splice(i, 1);
    };
  }

  /** 移除某插件注册的全部中间件 */
  removeByOwner(owner: string): number {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.owner !== owner);
    return before - this.entries.length;
  }

  /** 清空（仅用于测试/重置） */
  clear(): void {
    this.entries = [];
  }

  get size(): number {
    return this.entries.length;
  }

  /**
   * 执行管线
   * @param event 事件
   * @param terminal 管线走完后的终点（分发给插件监听器/命令）
   */
  async run(event: BotEvent, terminal: Next): Promise<void> {
    // 快照：执行期间新增的中间件不参与本次分发
    const entries = this.entries.slice();
    let index = -1;

    const dispatch = async (i: number): Promise<void> => {
      if (i <= index) throw new Error('next() 在同一中间件中被重复调用');
      index = i;

      const entry = entries[i];
      if (!entry) return terminal();

      // filter 不匹配 = 跳过，不是拦截
      if (entry.filter && !entry.filter(event)) return dispatch(i + 1);

      try {
        await entry.fn(event, () => dispatch(i + 1));
      } catch (err) {
        // 中间件抛错：上报后继续往下走，保证事件流不中断
        this.onError(err, entry.owner);
        await dispatch(i + 1);
      }
    };

    await dispatch(0);
  }

  private sort(): void {
    this.entries.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.seq - b.seq;
    });
  }
}
