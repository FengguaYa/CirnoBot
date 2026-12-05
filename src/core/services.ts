/**
 * 服务注册表 —— 插件间调用的基础设施
 *
 * 插件 A 提供能力，插件 B 使用能力，两者不直接 import 对方代码。
 * 这样插件可以独立装卸、重载，甚至未来跑在独立进程里。
 *
 * @example
 * // 提供方
 * ctx.provide('blacklist', { isBlocked: (qq) => ... })
 *
 * // 使用方
 * const bl = ctx.use<BlacklistService>('blacklist')
 * if (bl?.isBlocked('123')) ...
 */

export interface ServiceEntry {
  name: string;
  impl: unknown;
  /** 提供方插件名 */
  owner: string;
  version: string;
}

export class ServiceRegistry {
  private services = new Map<string, ServiceEntry>();

  /** 注册服务（同名会被覆盖，并返回被覆盖的旧条目） */
  provide(name: string, impl: unknown, owner: string, version = '1.0.0'): ServiceEntry | undefined {
    const previous = this.services.get(name);
    this.services.set(name, { name, impl, owner, version });
    return previous;
  }

  /** 获取服务实现 */
  use<T = unknown>(name: string): T | undefined {
    return this.services.get(name)?.impl as T | undefined;
  }

  /** 获取服务，不存在则抛错 */
  require<T = unknown>(name: string): T {
    const entry = this.services.get(name);
    if (!entry) throw new Error(`服务不存在: ${name}`);
    return entry.impl as T;
  }

  has(name: string): boolean {
    return this.services.has(name);
  }

  /** 移除某插件提供的全部服务 */
  removeByOwner(owner: string): number {
    let removed = 0;
    for (const [name, entry] of this.services) {
      if (entry.owner === owner) {
        this.services.delete(name);
        removed++;
      }
    }
    return removed;
  }

  /** 列出全部服务（供 WebUI 展示） */
  list(): Array<{ name: string; owner: string; version: string }> {
    return [...this.services.values()].map(({ name, owner, version }) => ({ name, owner, version }));
  }
}
