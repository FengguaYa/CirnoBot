/**
 * 资源生命周期
 *
 * 解决的问题：插件注册的定时器 / 事件监听 / 子进程 / 连接，
 * 在插件卸载或重载时必须被可靠回收，否则就是内存与事件泄漏。
 *
 * 所有资源都通过 ctx 注册，由宿主统一记账、统一释放 ——
 * 从架构上保证「卸载即干净」，而不是指望插件作者记得手动清理。
 */

export type Cleanup = () => void | Promise<void>;

/**
 * 一次性资源栈：后进先出释放，单个清理抛错不影响其余清理。
 */
export class DisposableStack {
  private items: Cleanup[] = [];
  private disposed = false;

  get size(): number {
    return this.items.length;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** 登记一个清理函数 */
  add(cleanup: Cleanup): Cleanup {
    if (this.disposed) {
      // 已释放后再登记：立即清理，避免泄漏
      void Promise.resolve()
        .then(cleanup)
        .catch(() => undefined);
      return cleanup;
    }
    this.items.push(cleanup);
    return cleanup;
  }

  /** 释放全部资源（幂等） */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const items = this.items;
    this.items = [];
    for (let i = items.length - 1; i >= 0; i--) {
      const fn = items[i];
      if (!fn) continue;
      try {
        await fn();
      } catch {
        // 单个清理失败不阻断其余清理
      }
    }
  }
}
