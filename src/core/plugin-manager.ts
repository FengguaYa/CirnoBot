/**
 * 插件加载器
 *
 * 内存模型（这是旧版内存泄漏的根治点）：
 *   1. 用 esbuild 把插件（含其本地相对依赖）打包成「单个 CJS 源码字符串」
 *   2. 在内存中通过 new Function 执行 —— 不写入 require.cache、不落盘
 *   3. 卸载时丢弃模块对象与 ctx 引用，V8 可完整回收
 *
 * 旧版用 `import(url?v=xxx)` 加载 ESM，模块图一旦进入缓存就永远不可释放；
 * 这里从根上绕开了这个问题。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import AdmZip from 'adm-zip';
import { build } from 'esbuild';
import type { ConfigStore } from '../config.js';
import type { AuthService } from '../auth.js';
import type { Logger } from '../logger.js';
import type { Bot } from './bot.js';
import { createPluginContext, type PluginContext } from './context.js';
import { DisposableStack } from './lifecycle.js';

/** 插件配置项在 WebUI 中的展示方式 */
export interface ConfigFieldUi {
  type?: 'text' | 'number' | 'password' | 'textarea' | 'select' | 'switch';
  label?: string;
  placeholder?: string;
  options?: Array<{ label: string; value: string | number }>;
  description?: string;
}

export type ConfigUi = Record<string, ConfigFieldUi>;

/** 插件默认导出对象的形状 */
export interface PluginDefinition {
  /** 插件名（缺省用目录名） */
  name?: string;
  version?: string;
  description?: string;
  /** 作者 */
  author?: string;
  /** 标签，用于分类与筛选 */
  tags?: string[];
  /** 配置默认值：WebUI 据此生成表单，类型由值推断 */
  config?: Record<string, unknown>;
  /** 配置项展示方式（可选，覆盖类型推断） */
  configUi?: ConfigUi;
  /** 插件入口：注册事件/命令/服务/UI */
  setup(ctx: PluginContext): void | Promise<void>;
}

export type PluginStatus = 'running' | 'disabled' | 'error';

export interface PluginRecord {
  /** 实际名 = 目录名（内部标识） */
  name: string;
  /** 显示名（WebUI 展示用，来自 package.json 的 displayName / name） */
  displayName: string;
  dir: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  status: PluginStatus;
  enabled: boolean;
  error: string | null;
  config: Record<string, unknown>;
  configUi: ConfigUi;
  pageCount: number;
  startedAt: number | null;
  ctx: PluginContext | null;
  stack: DisposableStack | null;
}

interface Registry {
  plugins: Record<string, { enabled: boolean }>;
}

const ENTRY_CANDIDATES = ['index.ts', 'index.js', 'index.mjs', 'index.cjs'];

/** 把用户给的插件名规整成安全的目录名 */
function sanitizeName(name: string): string {
  return String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80);
}

export class PluginManager {
  private rootDir: string;
  private pluginsDir: string;
  private configDir: string;
  private bot: Bot;
  private logger: Logger;
  private configStore: ConfigStore;
  private authService: AuthService | null;
  private plugins = new Map<string, PluginRecord>();
  private registryFile: string;
  private registry: Registry = { plugins: {} };

  constructor(options: {
    rootDir: string;
    bot: Bot;
    logger: Logger;
    config: ConfigStore;
    auth?: AuthService;
  }) {
    this.rootDir = options.rootDir;
    this.pluginsDir = path.join(options.rootDir, 'plugins');
    this.configDir = path.join(options.rootDir, 'config', 'plugins');
    this.bot = options.bot;
    this.logger = options.logger;
    this.configStore = options.config;
    this.authService = options.auth ?? null;
    this.registryFile = path.join(options.rootDir, 'config', 'registry.json');

    fs.mkdirSync(this.pluginsDir, { recursive: true });
    fs.mkdirSync(this.configDir, { recursive: true });
    this.loadRegistry();
  }

  // ---------- 注册表 ----------

  private loadRegistry(): void {
    try {
      if (fs.existsSync(this.registryFile)) {
        const raw = JSON.parse(fs.readFileSync(this.registryFile, 'utf8')) as Registry;
        if (raw && typeof raw === 'object' && raw.plugins) this.registry = raw;
      }
    } catch {
      this.registry = { plugins: {} };
    }
  }

  private saveRegistry(): void {
    fs.mkdirSync(path.dirname(this.registryFile), { recursive: true });
    fs.writeFileSync(this.registryFile, JSON.stringify(this.registry, null, 2), 'utf8');
  }

  // ---------- 扫描 ----------

  /** 列出 plugins/ 下所有看起来像插件的目录 */
  scan(): string[] {
    const out: string[] = [];
    let names: string[];
    try {
      names = fs.readdirSync(this.pluginsDir);
    } catch {
      return out;
    }

    for (const name of names) {
      if (name.startsWith('.') || name.startsWith('_')) continue;
      const dir = path.join(this.pluginsDir, name);
      try {
        if (!fs.statSync(dir).isDirectory()) continue;
      } catch {
        continue;
      }
      if (ENTRY_CANDIDATES.some((f) => fs.existsSync(path.join(dir, f)))) out.push(name);
    }
    return out;
  }

  list(): PluginRecord[] {
    return [...this.plugins.values()];
  }

  get(name: string): PluginRecord | undefined {
    return this.plugins.get(name);
  }

  /** 把插件移动到指定位置（保持启用/禁用前后的排序一致） */
  private moveTo(name: string, index: number): void {
    const record = this.plugins.get(name);
    if (!record) return;
    const entries = [...this.plugins.entries()].filter(([key]) => key !== name);
    const at = Math.max(0, Math.min(index, entries.length));
    entries.splice(at, 0, [name, record]);
    this.plugins = new Map(entries);
  }

  // ---------- 加载 ----------

  async load(name: string): Promise<PluginRecord> {
    const existing = this.plugins.get(name);
    let previousIndex = -1;
    if (existing) {
      // 已加载/运行中的插件直接返回；「禁用占位」记录需要丢弃后重新加载
      if (existing.status !== 'disabled') return existing;
      previousIndex = [...this.plugins.keys()].indexOf(name);
      this.plugins.delete(name);
    }

    const dir = path.join(this.pluginsDir, name);
    const record: PluginRecord = {
      name,
      displayName: name,
      dir,
      version: '',
      description: '',
      author: '',
      tags: [],
      status: 'error',
      enabled: false,
      error: null,
      config: {},
      configUi: {},
      pageCount: 0,
      startedAt: null,
      ctx: null,
      stack: null,
    };
    this.plugins.set(name, record);
    // 重新加载时回到原来的位置，避免启用/禁用导致排序变化
    if (previousIndex >= 0) this.moveTo(name, previousIndex);

    try {
      const entry = this.resolveEntry(dir);
      if (!entry) throw new Error('插件缺少入口文件（index.ts / index.js）');

      const pkg = this.readPkg(dir);
      // package.json 的元信息优先，ts 里的作为兜底
      const pkgMeta = {
        version: pkg.version,
        description: pkg.description,
        author: pkg.author,
        displayName: pkg.displayName ?? pkg.name,
        tags: pkg.tags,
      };

      // 1) 编译成单文件 CJS
      const code = await this.compile(entry);

      // 2) 内存执行
      const exported = this.execute(code, entry);
      const def = this.extractDefinition(exported, name);
      record.version = pkgMeta.version || def.version || '';
      record.description = pkgMeta.description || def.description || '';
      record.author = pkgMeta.author || def.author || '';
      record.tags =
        pkgMeta.tags && pkgMeta.tags.length > 0
          ? pkgMeta.tags
          : Array.isArray(def.tags)
            ? def.tags.map((t) => String(t)).filter(Boolean)
            : [];
      record.displayName = pkgMeta.displayName || def.name || name;
      record.configUi = def.configUi ?? {};

      // 3) 合并配置：默认值 ← 磁盘配置
      const configPath = path.join(this.configDir, name, 'config.json');
      const savedConfig = this.readJson(configPath);
      record.config = { ...(def.config ?? {}), ...savedConfig };

      // 4) 创建 ctx 并执行 setup
      const stack = new DisposableStack();
      record.stack = stack;
      const ctx = createPluginContext({
        bot: this.bot,
        name,
        version: record.version,
        description: record.description,
        config: record.config,
        logger: this.logger.child(`插件:${name}`),
        stack,
        paths: {
          dataPath: path.join(this.configDir, name),
          configPath,
          pluginPath: dir,
        },
        systemConfig: this.configStore.config,
        authService: this.authService,
      });
      record.ctx = ctx;

      await def.setup(ctx);

      record.status = 'running';
      record.enabled = true;
      record.startedAt = Date.now();
      record.pageCount = this.bot.listUiPages().filter((p) => p.plugin === name).length;

      this.registry.plugins[name] = { enabled: true };
      this.saveRegistry();
      this.logger.info(`插件已加载: ${name}`);
      return record;
    } catch (err) {
      record.status = 'error';
      record.error = (err as Error)?.message ?? String(err);
      this.logger.error(`插件加载失败 [${name}]:`, record.error);

      // 加载失败也要清理半成品资源
      if (record.stack) {
        await record.stack.dispose();
        record.stack = null;
      }
      this.bot.removePluginResources(name);
      record.ctx = null;
      return record;
    }
  }

  // ---------- 卸载 ----------

  async unload(name: string): Promise<void> {
    const record = this.plugins.get(name);
    if (!record) return;

    // 1) 先执行插件自己的清理（并释放它注册的全部资源）
    if (record.stack) {
      await record.stack.dispose();
      record.stack = null;
    }

    // 2) 再兜底清理内核侧登记的引用（中间件/服务/命令/UI/监听器）
    this.bot.removePluginResources(name);

    record.ctx = null;
    this.plugins.delete(name);
    this.logger.info(`插件已卸载: ${name}`);
  }

  async reload(name: string): Promise<PluginRecord> {
    await this.unload(name);
    return this.load(name);
  }

  /** 卸载全部插件（进程退出时调用） */
  async unloadAll(): Promise<void> {
    for (const name of [...this.plugins.keys()]) {
      await this.unload(name);
    }
  }

  /**
   * 禁用插件：卸载但保留一条 disabled 记录，这样列表里仍能看到并重新启用
   * 位置保持不变，避免「点了禁用就跳到末尾」。
   */
  async disable(name: string): Promise<void> {
    const existing = this.plugins.get(name);
    const index = [...this.plugins.keys()].indexOf(name);
    const snapshot = {
      displayName: existing?.displayName ?? name,
      version: existing?.version ?? '',
      description: existing?.description ?? '',
      author: existing?.author ?? '',
      tags: existing?.tags ?? [],
      config: existing?.config ?? {},
      configUi: existing?.configUi ?? {},
    };

    await this.unload(name);

    this.registry.plugins[name] = { enabled: false };
    this.saveRegistry();
    this.logger.info(`插件已禁用: ${name}`);

    this.plugins.set(name, {
      name,
      displayName: snapshot.displayName,
      dir: path.join(this.pluginsDir, name),
      version: snapshot.version,
      description: snapshot.description,
      author: snapshot.author,
      tags: snapshot.tags,
      status: 'disabled',
      enabled: false,
      error: null,
      config: snapshot.config,
      configUi: snapshot.configUi,
      pageCount: 0,
      startedAt: null,
      ctx: null,
      stack: null,
    });
    if (index >= 0) this.moveTo(name, index);
  }

  /**
   * 更新插件配置（热更新）
   *
   * 只写文件 + 更新 ctx.config + 通知插件（ctx.onConfigChange），
   * **不会重载插件** —— 连接不断、运行时状态不丢。
   */
  async updateConfig(name: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const plugin = this.plugins.get(name);
    if (!plugin) throw new Error(`插件不存在: ${name}`);
    if (!plugin.config) plugin.config = {};

    const merged = { ...plugin.config, ...patch };

    // 1) 写配置文件
    const configPath = path.join(this.configDir, name, 'config.json');
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');

    // 2) 同步到 ctx 并通知插件（热更新）
    plugin.config = merged;
    if (plugin.ctx && typeof plugin.ctx._applyConfig === 'function') {
      plugin.ctx._applyConfig(merged);
    }

    return merged;
  }

  /**
   * 删除插件：卸载 + 移除插件目录（可选同时删除配置与数据）
   */
  async removePlugin(name: string, options: { deleteConfig?: boolean } = {}): Promise<void> {
    const dir = path.join(this.pluginsDir, name);
    if (!this.plugins.has(name) && !fs.existsSync(dir)) {
      throw new Error(`插件不存在: ${name}`);
    }

    await this.unload(name);

    const reg = this.registry;
    if (reg.plugins[name]) {
      delete reg.plugins[name];
      this.saveRegistry();
    }

    await fs.promises.rm(dir, { recursive: true, force: true });

    if (options.deleteConfig) {
      await fs.promises.rm(path.join(this.configDir, name), { recursive: true, force: true });
    }

    this.logger.info(`插件已删除: ${name}${options.deleteConfig ? '（含配置与数据）' : ''}`);
  }

  async enable(name: string): Promise<PluginRecord> {
    return this.load(name);
  }

  /**
   * 从 zip 导入插件并加载
   * 兼容两种包结构：入口在根目录，或包内只有一个顶层目录。
   */
  async installFromZip(buffer: Buffer, desiredName?: string): Promise<PluginRecord> {
    let zip: AdmZip;
    try {
      zip = new AdmZip(buffer);
    } catch (err) {
      throw new Error(`不是有效的 zip 文件: ${(err as Error).message}`);
    }

    const entries = zip.getEntries().filter((e) => !e.isDirectory);
    if (entries.length === 0) throw new Error('压缩包为空');

    const hasRootIndex = entries.some((e) => {
      const n = e.entryName.replace(/\\/g, '/');
      return n === 'index.ts' || n === 'index.js' || n === 'index.mjs';
    });

    const tops = new Set<string>();
    for (const e of entries) {
      const parts = e.entryName.replace(/\\/g, '/').split('/').filter(Boolean);
      if (parts[0]) tops.add(parts[0]);
    }

    let name = desiredName?.trim();
    if (!name) {
      if (!hasRootIndex && tops.size === 1) name = [...tops][0];
      if (!name) {
        for (const e of entries) {
          const parts = e.entryName.replace(/\\/g, '/').split('/').filter(Boolean);
          // 兼容两种结构：zip 根目录的 package.json，或唯一顶层目录里的 package.json
          if (parts.length <= 2 && parts[parts.length - 1] === 'package.json') {
            try {
              const pkg = JSON.parse(e.getData().toString('utf8')) as { name?: string; displayName?: string };
              name = pkg.name || pkg.displayName;
            } catch {
              // ignore
            }
            if (name) break;
          }
        }
      }
      // 兜底：从入口源码里的 name 字段推断
      if (!name) {
        for (const e of entries) {
          const rel = e.entryName.replace(/\\/g, '/');
          if (!/^index\.(ts|js|mjs)$/.test(rel)) continue;
          try {
            const source = e.getData().toString('utf8');
            const match = /name\s*:\s*['"`]([^'"`]+)['"`]/.exec(source);
            if (match?.[1]) name = match[1];
          } catch {
            // ignore
          }
          break;
        }
      }
    }

    const finalName = sanitizeName(name || `plugin_${Date.now()}`);
    const targetDir = path.join(this.pluginsDir, finalName);
    if (fs.existsSync(targetDir)) {
      throw new Error(`插件目录已存在: ${finalName}（请先删除旧插件再导入）`);
    }

    fs.mkdirSync(targetDir, { recursive: true });
    const stripPrefix = hasRootIndex ? '' : tops.size === 1 ? `${[...tops][0]}/` : '';

    let wroteEntry = false;
    try {
      for (const e of entries) {
        let rel = e.entryName.replace(/\\/g, '/');
        if (stripPrefix && rel.startsWith(stripPrefix)) rel = rel.slice(stripPrefix.length);
        if (!rel) continue;

        const parts = rel.split('/').filter(Boolean);
        if (parts.some((p) => p === '..' || p === '.')) continue; // 防 zip-slip

        const outPath = path.resolve(targetDir, ...parts);
        if (!outPath.startsWith(path.resolve(targetDir) + path.sep)) continue;

        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, e.getData());

        if (parts.length === 1 && (parts[0] === 'index.ts' || parts[0] === 'index.js' || parts[0] === 'index.mjs')) {
          wroteEntry = true;
        }
      }
    } catch (err) {
      await fs.promises.rm(targetDir, { recursive: true, force: true });
      throw new Error(`解压失败: ${(err as Error).message}`);
    }

    if (!wroteEntry) {
      await fs.promises.rm(targetDir, { recursive: true, force: true });
      throw new Error('压缩包内未找到 index.ts / index.js');
    }

    this.logger.info(`已导入插件: ${finalName}`);
    return this.load(finalName);
  }

  /** 启动时加载全部启用插件 */
  async loadAll(): Promise<void> {
    const names = this.scan();
    this.logger.info(`发现 ${names.length} 个插件目录`);
    for (const name of names) {
      const wanted = this.registry.plugins[name]?.enabled;
      if (wanted === false) {
        // 被显式禁用：只占位，不加载
        this.plugins.set(name, {
          name,
          displayName: name,
          dir: path.join(this.pluginsDir, name),
          version: '',
          description: '',
          author: '',
          tags: [],
          status: 'disabled',
          enabled: false,
          error: null,
          config: {},
          configUi: {},
          pageCount: 0,
          startedAt: null,
          ctx: null,
          stack: null,
        });
        continue;
      }
      await this.load(name);
    }
  }

  // ---------- 内部工具 ----------

  private resolveEntry(dir: string): string | null {
    const pkg = this.readPkg(dir, true);
    if (pkg.main) {
      const abs = path.resolve(dir, pkg.main);
      if (fs.existsSync(abs)) return abs;
    }
    for (const candidate of ENTRY_CANDIDATES) {
      const abs = path.join(dir, candidate);
      if (fs.existsSync(abs)) return abs;
    }
    return null;
  }

  private readPkg(
    dir: string,
    raw = false,
  ): {
    name?: string;
    displayName?: string;
    version?: string;
    description?: string;
    author?: string;
    tags?: string[];
    main?: string;
  } {
    const file = path.join(dir, 'package.json');
    if (!fs.existsSync(file)) return {};
    try {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
      if (raw) return { main: typeof pkg['main'] === 'string' ? pkg['main'] : undefined };

      const author =
        typeof pkg['author'] === 'string'
          ? pkg['author']
          : pkg['author'] && typeof pkg['author'] === 'object' && typeof (pkg['author'] as { name?: unknown }).name === 'string'
            ? String((pkg['author'] as { name: string }).name)
            : undefined;

      return {
        name: typeof pkg['name'] === 'string' ? pkg['name'] : undefined,
        displayName: typeof pkg['displayName'] === 'string' ? pkg['displayName'] : undefined,
        version: typeof pkg['version'] === 'string' ? pkg['version'] : undefined,
        description: typeof pkg['description'] === 'string' ? pkg['description'] : undefined,
        author,
        tags: Array.isArray(pkg['tags']) ? pkg['tags'].map(String).filter(Boolean) : undefined,
      };
    } catch {
      return {};
    }
  }

  private readJson(file: string): Record<string, unknown> {
    try {
      if (!fs.existsSync(file)) return {};
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
      return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  /** 打包插件为单个 CJS 源码字符串（本地相对依赖被打进去，npm 依赖保持 external） */
  private async compile(entry: string): Promise<string> {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      target: 'node22',
      packages: 'external',
      sourcemap: false,
      logLevel: 'silent',
    });
    const output = result.outputFiles?.[0];
    if (!output) throw new Error('插件编译失败：无输出');
    return output.text;
  }

  /** 在内存中执行 CJS，不污染 require.cache */
  private execute(code: string, filename: string): unknown {
    const module = { exports: {} as unknown };
    const require = createRequire(filename);
    const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
    fn.call(module.exports, module.exports, require, module, filename, path.dirname(filename));
    return module.exports;
  }

  private extractDefinition(exported: unknown, fallbackName: string): PluginDefinition {
    const mod = exported as Record<string, unknown> | null;
    const candidate = (mod?.['default'] ?? mod) as unknown;

    if (!candidate || typeof candidate !== 'object') {
      throw new Error('插件必须 export default 一个对象');
    }

    const def = candidate as Partial<PluginDefinition>;
    if (typeof def.setup !== 'function') {
      throw new Error('插件缺少 setup(ctx) 函数');
    }

    return {
      ...def,
      name: def.name ?? fallbackName,
      setup: def.setup.bind(candidate),
    } as PluginDefinition;
  }
}
