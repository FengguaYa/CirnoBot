/**
 * HTTP 服务
 *
 * - 反爬：全局 X-Robots-Tag + robots.txt 全禁
 * - 认证：管理员（口令）/ 普通用户（QQ 验证码）双身份
 * - EULA：首次登录未同意时，除认证接口外一律 403
 * - 插件 UI：声明式页面 / 扩展页面（iframe）/ slot 注入，均带权限过滤
 */

import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import type { AuthService, Session } from '../auth.js';
import type { ConfigStore } from '../config.js';
import type { Bot } from '../core/bot.js';
import type { PluginManager } from '../core/plugin-manager.js';
import type { UiAccess, UiSession } from '../core/ui.js';
import type { Logger } from '../logger.js';
import { applyUpdate, checkUpdate, downloadUpdate, mirrorName, REPO } from '../update.js';

export interface AppOptions {
  config: ConfigStore;
  bot: Bot;
  plugins: PluginManager;
  auth: AuthService;
  logger: Logger;
  webuiDir: string;
  version: string;
  rootDir: string;
}

/** 无需登录即可访问 */
const PUBLIC_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/login-methods',
  '/api/auth/request-code',
  '/api/auth/login-code',
  '/api/ui/public-slots',
  '/api/ui/public-login',
  '/api/ui/public-hidden',
]);

/** EULA 未同意时仍允许访问（用于完成同意流程） */
const EULA_ALLOWED = new Set([
  '/api/auth/me',
  '/api/auth/eula',
  '/api/auth/eula-text',
  '/api/auth/logout',
  '/api/auth/password',
  '/api/auth/status',
]);

/** 仅管理员可访问的接口前缀 */
const ADMIN_PREFIXES = [
  '/api/plugins',
  '/api/logs',
  '/api/settings',
  '/api/services',
  '/api/commands',
  '/api/status',
  '/api/memory',
  '/api/update',
];

const ROBOTS_TAG = 'noindex, nofollow, noarchive, nosnippet, noimageindex';

const COOKIE_NAME = 'cirno_session';

/** 解析指定 Cookie */
function readCookie(header: string | undefined, name: string): string {
  if (!header) return '';
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(header);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1] ?? '');
  } catch {
    return match[1] ?? '';
  }
}

/** 会话 Cookie：扩展页面的子资源（css/js）请求靠它自动携带凭证 */
function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function extractToken(request: FastifyRequest): string {
  // 1) Cookie（优先：iframe 子资源无法带 Authorization / query）
  const fromCookie = readCookie(request.headers.cookie, COOKIE_NAME);
  if (fromCookie) return fromCookie;

  // 2) Authorization: Bearer
  const auth = request.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim();

  // 3) ?token=
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    return url.searchParams.get('token') ?? '';
  } catch {
    return '';
  }
}

interface SessionRequest extends FastifyRequest {
  session?: Session;
}

export async function createServer(options: AppOptions): Promise<FastifyInstance> {
  const { config, bot, plugins, auth, logger, webuiDir, version, rootDir } = options;

  const app = Fastify({ logger: false, bodyLimit: 32 * 1024 * 1024 });

  await app.register(multipart, { limits: { fileSize: 32 * 1024 * 1024 } });

  // 统一错误响应：把抛出的业务异常转成 { error } 且用 4xx，前端可直接展示 message
  app.setErrorHandler((error, _request, reply) => {
    const err = error as { statusCode?: number; message?: string };
    const status = typeof err.statusCode === 'number' ? err.statusCode : 500;
    const code = status >= 500 ? 400 : status;
    reply.code(code).send({ error: err.message || '请求处理失败' });
  });

  fs.mkdirSync(webuiDir, { recursive: true });
  await app.register(fastifyStatic, { root: webuiDir, prefix: '/' });

  // ---------- 反爬 ----------

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Robots-Tag', ROBOTS_TAG);
    return payload;
  });

  app.get('/robots.txt', async (_request, reply) => {
    return reply.type('text/plain; charset=utf-8').send('User-agent: *\nDisallow: /\n');
  });

  // ---------- 认证关卡 ----------

  app.addHook('onRequest', async (request, reply) => {
    const pathname = request.url.split('?')[0] ?? request.url;
    if (!pathname.startsWith('/api/')) return;

    if (PUBLIC_PATHS.has(pathname)) return;
    // 插件自定义登录方式（POST /api/auth/login-method/:id）
    if (pathname.startsWith('/api/auth/login-method/')) return;

    // 插件接口在各自的 handler 里按路由声明的 access 判断（支持 public）
    if (pathname.startsWith('/api/plugin/')) return;

    const session = auth.get(extractToken(request));
    if (!session) {
      await reply.code(401).send({ error: '未登录或会话已过期', code: 'UNAUTHORIZED' });
      return;
    }
    (request as SessionRequest).session = session;

    // EULA 关卡
    if (!auth.eulaAccepted && !EULA_ALLOWED.has(pathname)) {
      await reply.code(403).send({ error: '请先阅读并同意使用协议', code: 'EULA_REQUIRED' });
      return;
    }

    // 管理员专属接口
    if (session.role !== 'admin' && ADMIN_PREFIXES.some((p) => pathname.startsWith(p))) {
      await reply.code(403).send({ error: '需要管理员权限', code: 'FORBIDDEN' });
    }
  });

  const sessionOf = (request: FastifyRequest): Session => {
    const session = (request as SessionRequest).session;
    if (!session) throw new Error('未登录');
    return session;
  };

  // ---------- 认证接口 ----------

  app.post('/api/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as { password?: string };
    try {
      const session = auth.loginAdmin(String(body.password ?? ''));
      const maxAge = Math.max(60, Math.floor((session.expiresAt - Date.now()) / 1000));
      reply.header('Set-Cookie', sessionCookie(session.token, maxAge));
      return {
        ok: true,
        token: session.token,
        role: session.role,
        eulaAccepted: auth.eulaAccepted,
        passwordIsDefault: config.config.server.passwordIsDefault,
      };
    } catch (err) {
      return reply.code(401).send({ error: (err as Error).message, code: 'BAD_PASSWORD' });
    }
  });

  app.post('/api/auth/request-code', async (request, reply) => {
    if (!auth.userLoginEnabled) {
      return reply.code(403).send({ error: '本站未开放普通用户登录', code: 'USER_LOGIN_DISABLED' });
    }
    const body = (request.body ?? {}) as { qq?: string };
    try {
      const result = await auth.requestUserCode(String(body.qq ?? '').trim());
      return { ok: true, ttl: result.ttl };
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login-code', async (request, reply) => {
    const body = (request.body ?? {}) as { qq?: string; code?: string };
    try {
      const session = auth.loginWithCode(String(body.qq ?? ''), String(body.code ?? ''));
      const maxAge = Math.max(60, Math.floor((session.expiresAt - Date.now()) / 1000));
      reply.header('Set-Cookie', sessionCookie(session.token, maxAge));
      return { ok: true, token: session.token, role: session.role, eulaAccepted: auth.eulaAccepted };
    } catch (err) {
      return reply.code(401).send({ error: (err as Error).message });
    }
  });

  app.get('/api/auth/me', async (request) => {
    const session = sessionOf(request);
    return {
      role: session.role,
      userId: session.userId ?? null,
      eulaAccepted: auth.eulaAccepted,
      passwordIsDefault: config.config.server.passwordIsDefault,
      userLoginEnabled: auth.userLoginEnabled,
      version,
    };
  });

  app.get('/api/auth/status', async () => ({
    eulaAccepted: auth.eulaAccepted,
    userLoginEnabled: auth.userLoginEnabled,
    needLogin: true,
  }));

  app.get('/api/auth/eula-text', async (_request, reply) => {
    const file = path.join(rootDir, 'EULA.md');
    if (!fs.existsSync(file)) {
      return reply.type('text/plain; charset=utf-8').send('协议文件缺失（EULA.md）');
    }
    return reply.type('text/markdown; charset=utf-8').send(fs.readFileSync(file, 'utf8'));
  });

  app.post('/api/auth/eula', async (request) => {
    const body = (request.body ?? {}) as { accept?: boolean };
    if (body.accept !== true) throw new Error('必须同意协议才能继续使用');
    auth.acceptEula();
    return { ok: true, passwordIsDefault: config.config.server.passwordIsDefault };
  });

  app.post('/api/auth/password', async (request) => {
    const body = (request.body ?? {}) as { oldPassword?: string; newPassword?: string };
    auth.changePassword(String(body.oldPassword ?? ''), String(body.newPassword ?? ''));
    return { ok: true };
  });

  // ---------- 插件自定义登录方式 ----------

  /** 列出可用的登录方式（登录页用，无需登录） */
  app.get('/api/auth/login-methods', async () =>
    bot.listLoginMethods().map((m) => ({
      id: m.id,
      label: m.label,
      description: m.description ?? '',
      icon: m.icon ?? '',
      fields: m.fields,
      plugin: m.plugin,
    })),
  );

  /** 使用某个登录方式登录：由插件校验并创建会话 */
  app.post('/api/auth/login-method/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const method = bot.getLoginMethod(id);
    if (!method) return reply.code(404).send({ error: '登录方式不存在' });

    const body = (request.body ?? {}) as Record<string, unknown>;
    const result = await method.handle(body);
    if (!result?.token) throw new Error('登录失败：未返回会话');

    const session = auth.get(result.token);
    if (!session) throw new Error('登录失败：会话无效');
    if (!auth.eulaAccepted) return reply.code(403).send({ error: 'EULA_NOT_ACCEPTED', needEula: true });

    const maxAge = Math.max(60, Math.floor((session.expiresAt - Date.now()) / 1000));
    reply.header('Set-Cookie', sessionCookie(result.token, maxAge));
    return { ok: true, token: result.token, role: session.role, userId: session.userId ?? null };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    auth.logout(extractToken(request));
    reply.header('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  });

  // ---------- 状态 ----------

  app.get('/api/status', async () => ({ name: 'CirnoBot', version, ...bot.status() }));

  app.get('/api/memory', async () => {
    const m = process.memoryUsage();
    return { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external };
  });

  // ---------- 插件管理（管理员） ----------

  app.get('/api/plugins', async () =>
    plugins.list().map((p) => ({
      name: p.name,
      displayName: p.displayName,
      version: p.version,
      description: p.description,
      author: p.author,
      tags: p.tags,
      status: p.status,
      enabled: p.enabled,
      error: p.error,
      pageCount: p.pageCount,
      startedAt: p.startedAt,
      config: p.config,
      configUi: p.configUi,
    })),
  );

  /** 导入插件（zip 上传） */
  app.post('/api/plugins/import', async (request, reply) => {
    // multipart 文件对象：只用到 toBuffer 与 fields
    let file: any;
    try {
      file = await request.file();
    } catch {
      file = undefined;
    }
    if (!file) return reply.code(400).send({ error: '未收到文件，请选择一个 .zip' });

    const buffer = await file.toBuffer();
    if (buffer.length === 0) return reply.code(400).send({ error: '文件为空' });

    const fields = (file.fields ?? {}) as Record<string, { value?: unknown } | undefined>;
    const desiredName = typeof fields['name']?.value === 'string' ? String(fields['name'].value) : undefined;

    const record = await plugins.installFromZip(buffer, desiredName);
    if (record.status === 'error') {
      return reply.code(400).send({ error: record.error ?? '插件加载失败' });
    }
    return { ok: true, plugin: { name: record.name, status: record.status } };
  });

  app.post('/api/plugins/:name/enable', async (request, reply) => {
    const { name } = request.params as { name: string };
    const record = await plugins.enable(name);
    if (record.status === 'error') return reply.code(400).send({ error: record.error });
    return { ok: true, plugin: record };
  });

  app.post('/api/plugins/:name/disable', async (request) => {
    const { name } = request.params as { name: string };
    await plugins.disable(name);
    return { ok: true };
  });

  app.post('/api/plugins/:name/reload', async (request, reply) => {
    const { name } = request.params as { name: string };
    const record = await plugins.reload(name);
    if (record.status === 'error') return reply.code(400).send({ error: record.error });
    return { ok: true, plugin: record };
  });

  /** 删除插件（可选同时删除配置与数据） */
  app.delete('/api/plugins/:name', async (request) => {
    const { name } = request.params as { name: string };
    const body = (request.body ?? {}) as { deleteConfig?: boolean };
    await plugins.removePlugin(name, { deleteConfig: body.deleteConfig === true });
    return { ok: true };
  });

  app.get('/api/plugins/:name/config', async (request, reply) => {
    const { name } = request.params as { name: string };
    const record = plugins.get(name);
    if (!record) return reply.code(404).send({ error: '插件不存在' });
    return { config: record.config };
  });

  app.post('/api/plugins/:name/config', async (request, reply) => {
    const { name } = request.params as { name: string };
    const record = plugins.get(name);
    if (!record || !record.ctx) return reply.code(404).send({ error: '插件不存在或未加载' });
    const patch = (request.body ?? {}) as Record<string, unknown>;

    // 热更新：写文件 + 更新 ctx.config + 通知插件，不重载
    const next = await plugins.updateConfig(name, patch);
    return { ok: true, config: next };
  });

  // ---------- 日志 ----------

  app.get('/api/logs', async (request) => {
    const query = request.query as { limit?: string; level?: string };
    const limit = Number(query.limit ?? 200);
    const rank: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40 };
    let entries = [...logger.ring];
    if (query.level && rank[query.level]) {
      const min = rank[query.level] ?? 0;
      entries = entries.filter((e) => (rank[e.level] ?? 0) >= min);
    }
    return { logs: entries.slice(-Math.max(1, Math.min(limit, 2000))) };
  });

  /** 清理日志：内存缓冲 + logs/ 下的文件 */
  app.post('/api/logs/clear', async () => {
    const result = logger.clear();
    logger.info(`日志已清空（删除 ${result.files} 个文件）`);
    return { ok: true, removedFiles: result.files };
  });

  // ---------- SSE ----------

  app.get('/api/events', (request, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
      'X-Robots-Tag': ROBOTS_TAG,
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');

    const send = (event: string, data: unknown): void => {
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        // 已关闭
      }
    };

    send('hello', { ok: true, time: Date.now() });
    const unsubscribeLog = logger.subscribe((entry) => send('log', entry));

    let lastStatus = JSON.stringify(bot.status());
    const statusTimer = setInterval(() => {
      const current = JSON.stringify(bot.status());
      if (current !== lastStatus) {
        lastStatus = current;
        send('status', JSON.parse(current) as unknown);
      }
    }, 2000);

    const cleanup = (): void => {
      clearInterval(statusTimer);
      unsubscribeLog();
    };
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
  });

  // ---------- 服务 / 命令 ----------

  app.get('/api/services', async () => bot.services.list());

  app.get('/api/commands', async () =>
    bot.commands.list().map((c) => ({
      name: c.name,
      aliases: c.aliases,
      description: c.description,
      usage: c.usage,
      plugin: c.owner,
    })),
  );

  // ---------- 插件 UI（按会话过滤） ----------

  const uiSessionOf = (request: FastifyRequest): UiSession => {
    const s = sessionOf(request);
    return { role: s.role, ...(s.userId ? { userId: s.userId } : {}) };
  };

  app.get('/api/ui/pages', async (request) => bot.listUiPages(uiSessionOf(request)));

  /** 登录页专用：无需登录即可获取（插件用来注入「用 QQ 登录」等入口） */
  app.get('/api/ui/public-slots', async () =>
    bot.listUiSlots({ role: 'admin' }).filter((s) => s.name.startsWith('login.')),
  );

  /** 登录页覆盖：插件可修改标题/副标题/logo/提示/页脚 */
  app.get('/api/ui/public-login', async () => bot.getLoginOverride());

  /** 被插件隐藏的 UI 元素（登录页与主界面共用） */
  app.get('/api/ui/public-hidden', async () => bot.listHiddenElements());

  app.get('/api/ui/slots', async (request) => bot.listUiSlots(uiSessionOf(request)));

  app.get('/api/ui/extensions', async (request) => bot.listUiExtensions(uiSessionOf(request)));

  // ---------- 扩展页面（插件自己的 WebUI） ----------

  const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.txt': 'text/plain; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
  };

  async function serveExtension(
    request: FastifyRequest,
    // 内部工具函数，reply 需要链式调用 code/type/header/send
    reply: any,
    subPath: string,
  ): Promise<unknown> {
    const { plugin, id } = request.params as { plugin: string; id: string };
    const session = sessionOf(request);
    const ext = bot.getUiExtension(plugin, id);
    if (!ext) return reply.code(404).send({ error: '扩展页面不存在' });
    if (ext.access !== 'user' && session.role !== 'admin') {
      return reply.code(403).send({ error: '需要管理员权限' });
    }

    const base = path.resolve(rootDir, 'plugins', plugin);

    // 内联 HTML / 单文件
    if (!ext.dir) {
      let html = ext.html ?? '';
      if (!html && ext.file) {
        const target = path.resolve(base, ext.file);
        if (!target.startsWith(base + path.sep)) return reply.code(400).send({ error: '非法路径' });
        if (!fs.existsSync(target)) return reply.code(404).send({ error: '文件不存在' });
        html = fs.readFileSync(target, 'utf8');
      }
      return reply
        .type('text/html; charset=utf-8')
        .header('X-Robots-Tag', ROBOTS_TAG)
        .header('Content-Security-Policy', "frame-ancestors 'self'")
        .send(html || '<p>空扩展页面</p>');
    }

    // 静态目录（插件自己的完整 WebUI）
    const root = path.resolve(base, ext.dir);
    const rel = subPath || 'index.html';
    let file = path.resolve(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) {
      return reply.code(400).send({ error: '非法路径' });
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {
      const fallback = path.join(root, 'index.html');
      if (fs.existsSync(fallback)) file = fallback;
      else return reply.code(404).send({ error: '文件不存在' });
    }

    const mime = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    return reply
      .type(mime)
      .header('X-Robots-Tag', ROBOTS_TAG)
      .header('Content-Security-Policy', "frame-ancestors 'self'")
      .send(fs.readFileSync(file));
  }

  app.get('/api/ext/:plugin/:id', async (request, reply) => serveExtension(request, reply, ''));

  app.get('/api/ext/:plugin/:id/*', async (request, reply) => {
    const params = request.params as { '*': string };
    return serveExtension(request, reply, params['*'] ?? '');
  });

  // ---------- 关于 ----------

  app.get('/api/about', async () => ({
    name: 'CirnoBot',
    version,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    uptime: Math.floor(process.uptime()),
    plugins: plugins.list().length,
    license: 'MIT',
  }));

  // ---------- 在线更新 ----------

  app.get('/api/update/config', async () => ({
    source: config.config.update.source,
    mirror: config.config.update.mirror,
    mirrors: config.config.update.mirrors.map((prefix) => ({ prefix, name: mirrorName(prefix) })),
    repo: REPO,
    current: version,
  }));

  app.post('/api/update/config', async (request) => {
    const body = (request.body ?? {}) as { source?: string; mirror?: string; mirrors?: string[] };
    const cfg = config.config.update;

    if (body.source === 'auto' || body.source === 'direct' || body.source === 'mirror') {
      cfg.source = body.source;
    }
    if (typeof body.mirror === 'string') cfg.mirror = body.mirror;

    if (Array.isArray(body.mirrors)) {
      const cleaned = body.mirrors
        .map((item) => String(item).trim())
        .filter((item, index, arr) => arr.indexOf(item) === index)
        .slice(0, 30);
      if (cleaned.length > 0) cfg.mirrors = cleaned;
    }

    config.save();
    return { ok: true };
  });

  app.get('/api/update/check', async (request) => {
    const query = request.query as { source?: string; mirror?: string };
    const source =
      query.source === 'auto' || query.source === 'direct' || query.source === 'mirror'
        ? query.source
        : config.config.update.source;
    const mirror = typeof query.mirror === 'string' ? query.mirror : config.config.update.mirror;

    return checkUpdate({
      currentVersion: version,
      source,
      mirror,
      mirrors: config.config.update.mirrors,
    });
  });

  /** 下载指定版本的更新包（不安装） */
  app.post('/api/update/download', async (request) => {
    const body = (request.body ?? {}) as { tag?: string };
    const info = await checkUpdate({
      currentVersion: version,
      source: config.config.update.source,
      mirror: config.config.update.mirror,
      mirrors: config.config.update.mirrors,
    });
    if (!info.ok) throw new Error(info.error ?? '检查更新失败');

    const release = body.tag ? info.releases.find((r) => r.tag === body.tag) : info.releases[0];
    if (!release) throw new Error('没有找到指定版本');

    const result = await downloadUpdate({
      release,
      mirrors: config.config.update.mirrors,
      cacheDir: path.join(rootDir, 'config', '.update_cache'),
    });

    return { ok: true, tag: release.tag, ...result };
  });

  /** 下载并应用更新（覆盖程序文件，保留配置/日志/用户插件） */
  app.post('/api/update/apply', async (request) => {
    const body = (request.body ?? {}) as { tag?: string };
    const info = await checkUpdate({
      currentVersion: version,
      source: config.config.update.source,
      mirror: config.config.update.mirror,
      mirrors: config.config.update.mirrors,
    });
    if (!info.ok) throw new Error(info.error ?? '检查更新失败');

    const release = body.tag ? info.releases.find((r) => r.tag === body.tag) : info.releases[0];
    if (!release) throw new Error('没有找到指定版本');

    const download = await downloadUpdate({
      release,
      mirrors: config.config.update.mirrors,
      cacheDir: path.join(rootDir, 'config', '.update_cache'),
    });

    const applied = await applyUpdate({ zipPath: download.path, rootDir });

    logger.info(
      `更新已应用: ${release.tag}（覆盖 ${applied.updated} 个文件，跳过 ${applied.skipped} 个，备份在 ${applied.backupDir}）`,
    );

    return { ok: true, tag: release.tag, ...applied, needRestart: true };
  });

  // ---------- 插件自定义接口 ----------

  app.route({
    method: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    url: '/api/plugin/:plugin/*',
    handler: async (request, reply) => {
      const params = request.params as { plugin: string; '*': string };
      const sub = params['*'] ?? '';
      const matched = bot.matchPluginApi(params.plugin, request.method, sub);
      if (!matched) return reply.code(404).send({ error: `插件接口不存在: ${request.method} ${sub}` });

      const access = matched.route.access;
      let session: Session | null = null;
      if (access !== 'public') {
        session = auth.get(extractToken(request)) ?? null;
        if (!session) {
          return reply.code(401).send({ error: '未登录或会话已过期', code: 'UNAUTHORIZED' });
        }
        if (!auth.eulaAccepted) {
          return reply.code(403).send({ error: '请先阅读并同意使用协议', code: 'EULA_REQUIRED' });
        }
        if (access === 'admin' && session.role !== 'admin') {
          return reply.code(403).send({ error: '需要管理员权限' });
        }
      }

      try {
        const result = await matched.route.handler({
          method: request.method,
          params: matched.params,
          query: (request.query ?? {}) as Record<string, string>,
          body: request.body,
          session: session
            ? { role: session.role, ...(session.userId ? { userId: session.userId } : {}) }
            : null,
        });
        return result ?? { ok: true };
      } catch (err) {
        logger.error(`插件接口异常 [${params.plugin}/${sub}]:`, (err as Error)?.message ?? err);
        return reply.code(500).send({ error: (err as Error)?.message ?? '插件接口异常' });
      }
    },
  });

  // ---------- 设置 ----------

  app.get('/api/settings', async () => ({
    server: {
      host: config.config.server.host,
      port: config.config.server.port,
      passwordIsDefault: config.config.server.passwordIsDefault,
    },
    auth: config.config.auth,
    logs: config.config.logs,
    logLevel: config.config.logLevel,
    eulaAccepted: config.config.server.eulaAccepted,
  }));

  app.post('/api/settings', async (request) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    let needRestart = false;

    // 监听地址 / 端口
    if (body['server'] && typeof body['server'] === 'object') {
      const src = body['server'] as Record<string, unknown>;
      if (typeof src['host'] === 'string' && src['host'].trim()) {
        const host = src['host'].trim();
        if (host !== config.config.server.host) {
          config.config.server.host = host;
          needRestart = true;
        }
      }
      if (src['port'] !== undefined) {
        const port = Number(src['port']);
        if (Number.isInteger(port) && port >= 1 && port <= 65535) {
          if (port !== config.config.server.port) {
            config.config.server.port = port;
            needRestart = true;
          }
        } else {
          throw new Error('端口必须是 1-65535 之间的整数');
        }
      }
    }

    if (body['logs'] && typeof body['logs'] === 'object') {
      const src = body['logs'] as Record<string, unknown>;
      for (const key of ['maxFileMB', 'maxTotalMB', 'retainDays'] as const) {
        const value = Number(src[key]);
        if (Number.isFinite(value) && value >= 0) {
          (config.config.logs as unknown as Record<string, unknown>)[key] = Math.floor(value);
        }
      }
      if (typeof src['enabled'] === 'boolean') config.config.logs.enabled = src['enabled'];
    }

    if (body['auth'] && typeof body['auth'] === 'object') {
      const src = body['auth'] as Record<string, unknown>;
      if (typeof src['userLogin'] === 'boolean') config.config.auth.userLogin = src['userLogin'];
      const hours = Number(src['sessionHours']);
      if (Number.isFinite(hours) && hours >= 1) config.config.auth.sessionHours = Math.floor(hours);
    }

    if (typeof body['logLevel'] === 'string') {
      const level = body['logLevel'];
      if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') {
        config.config.logLevel = level;
        logger.level = level;
      }
    }

    config.save();
    return { ok: true, needRestart };
  });

  // ---------- 静态回退（SPA） ----------

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = request.url.split('?')[0] ?? '/';
    if (pathname.startsWith('/api/')) {
      return reply.code(404).send({ error: '接口不存在' });
    }
    const indexFile = path.join(webuiDir, 'index.html');
    if (fs.existsSync(indexFile)) {
      return reply.type('text/html; charset=utf-8').send(fs.readFileSync(indexFile));
    }
    return reply
      .type('text/html; charset=utf-8')
      .send('<h1>CirnoBot</h1><p>WebUI 尚未构建，请先在 webui/ 执行 npm run build。</p>');
  });

  return app;
}
