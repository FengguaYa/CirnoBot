/**
 * CirnoBot 入口
 *
 * 启动顺序：配置 → 日志 → 认证 → 内核 → 插件（含适配器）→ HTTP
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { LogFileWriter } from './log-file.js';
import { AuthService } from './auth.js';
import { Bot } from './core/bot.js';
import { PluginManager } from './core/plugin-manager.js';
import { rootLogger as logger } from './logger.js';
import { createServer } from './server/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const VERSION: string = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

async function main(): Promise<void> {
  // 全局兜底：插件造成的未捕获异常不允许干掉宿主
  process.on('unhandledRejection', (reason) => {
    try {
      logger.error('[未处理拒绝]', reason);
    } catch {
      // ignore
    }
  });
  process.on('uncaughtException', (err) => {
    try {
      logger.error('[未捕获异常]', err?.message ?? err);
    } catch {
      // ignore
    }
  });

  const configStore = loadConfig(ROOT_DIR);

  // 环境变量覆盖（多实例并存 / 容器部署）
  if (process.env.CIRNOBOT_PORT) {
    const port = Number(process.env.CIRNOBOT_PORT);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) configStore.config.server.port = port;
  }
  if (process.env.CIRNOBOT_HOST) {
    configStore.config.server.host = process.env.CIRNOBOT_HOST;
  }

  logger.level = configStore.config.logLevel;
  logger.ringMax = configStore.config.logMaxEntries;

  // 日志文件：按天分文件 + 配额清理
  const logsCfg = configStore.config.logs;
  if (logsCfg.enabled) {
    const writer = new LogFileWriter({
      dir: path.resolve(ROOT_DIR, logsCfg.dir),
      maxFileBytes: logsCfg.maxFileMB * 1024 * 1024,
      maxTotalBytes: logsCfg.maxTotalMB * 1024 * 1024,
      retainDays: logsCfg.retainDays,
    });
    logger.setFileWriter(writer);
    logger.info(`日志目录: ${writer.directory}`);
  }

  logger.info(`CirnoBot v${VERSION} 启动中 | Node ${process.version} | PID ${process.pid}`);

  // 内核
  const bot = new Bot({ logger });

  // 认证（sendCode 依赖 bot，稍后才连接，调用时若未连接会抛错并提示）
  const auth = new AuthService({
    config: configStore,
    logger: logger.child('auth'),
    sendCode: async (qq, code) => {
      await bot.send(
        { chatType: 'private', userId: qq },
        `CirnoBot 网页端登录验证码：${code}\n${Math.floor(configStore.config.auth.codeTtlSeconds / 60)} 分钟内有效，请勿泄露。`,
      );
    },
  });

  // 仍是默认口令 → 轮换成新口令（用户没改过就不该长期用同一个）
  const rotated = auth.rotateDefaultPassword();
  if (rotated) {
    logger.warn('==============================================');
    logger.warn(` 网页端访问口令: ${rotated}`);
    logger.warn(' （上次未修改默认口令，本次已自动更换）');
    logger.warn('==============================================');
  }

  // 插件
  const plugins = new PluginManager({
    rootDir: ROOT_DIR,
    bot,
    logger: logger.child('plugins'),
    config: configStore,
    auth,
  });

  // HTTP
  const distDir = path.join(ROOT_DIR, 'webui', 'dist');
  const webuiDir = fs.existsSync(path.join(distDir, 'index.html')) ? distDir : path.join(ROOT_DIR, 'webui');
  const app = await createServer({
    config: configStore,
    bot,
    plugins,
    auth,
    logger,
    webuiDir,
    version: VERSION,
    rootDir: ROOT_DIR,
  });

  const { host, port } = configStore.config.server;
  await app.listen({ host, port });
  logger.info(`网页端: http://${host}:${port}`);

  // 加载插件
  await plugins.loadAll();

  // 插件全部加载完后统一启动适配器
  await bot.startAdapters();

  const status = plugins.list();
  logger.info(
    `启动完成：${status.filter((p) => p.status === 'running').length}/${status.length} 个插件运行中`,
  );

  // 定期清理过期会话与验证码
  const cleanupTimer = setInterval(() => auth.cleanup(), 10 * 60 * 1000);
  cleanupTimer.unref?.();

  // 优雅退出
  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`收到 ${signal}，正在退出...`);
    try {
      await plugins.unloadAll();
    } catch {
      // ignore
    }
    await bot.stopAdapters().catch(() => undefined);
    app.close().catch(() => undefined);
    setTimeout(() => process.exit(0), 300).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: Error) => {
  console.error('启动失败:', err);
  process.exit(1);
});
