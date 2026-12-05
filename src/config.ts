/**
 * 配置（config/config.json）
 *
 * 用 zod 定义 schema：默认值、校验、类型全部来自同一份定义。
 *
 * 口令不再明文存储：保存 scrypt 哈希 + salt。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DEFAULT_MIRRORS } from './update.js';

export const ConfigSchema = z.object({
  server: z
    .object({
      host: z.string().default('127.0.0.1'),
      port: z.number().int().min(1).max(65535).default(3081),
      /** 口令哈希（scrypt） */
      passwordHash: z.string().default(''),
      /** 哈希盐 */
      passwordSalt: z.string().default(''),
      /** true = 仍是自动生成的默认口令，下次启动会轮换 */
      passwordIsDefault: z.boolean().default(true),
      /** 是否已同意 EULA */
      eulaAccepted: z.boolean().default(false),
      eulaVersion: z.string().default('1'),
    })
    .default({
      host: '127.0.0.1',
      port: 3081,
      passwordHash: '',
      passwordSalt: '',
      passwordIsDefault: true,
      eulaAccepted: false,
      eulaVersion: '1',
    }),

  auth: z
    .object({
      /** 会话有效期（小时） */
      sessionHours: z.number().int().min(1).max(720).default(24),
      /** 是否允许普通用户用 QQ 号登录 */
      userLogin: z.boolean().default(true),
      /** 验证码有效期（秒） */
      codeTtlSeconds: z.number().int().min(30).max(3600).default(300),
    })
    .default({ sessionHours: 24, userLogin: true, codeTtlSeconds: 300 }),

  logs: z
    .object({
      /** 是否写入日志文件 */
      enabled: z.boolean().default(true),
      /** 日志目录（相对项目根目录） */
      dir: z.string().default('logs'),
      /** 单文件上限（MB） */
      maxFileMB: z.number().int().min(1).max(1024).default(50),
      /** 总量上限（MB） */
      maxTotalMB: z.number().int().min(1).max(102400).default(1024),
      /** 保留天数（0 = 不按时间清理） */
      retainDays: z.number().int().min(0).max(3650).default(7),
    })
    .default({ enabled: true, dir: 'logs', maxFileMB: 50, maxTotalMB: 1024, retainDays: 7 }),

  /** OneBot 11 连接配置（适配器插件读取） */
  onebot11: z
    .object({
      mode: z.enum(['ws', 'ws-reverse']).default('ws'),
      url: z.string().default('ws://127.0.0.1:3001/'),
      token: z.string().default(''),
      port: z.number().int().min(1).max(65535).default(8090),
      path: z.string().default('/ws'),
      heartbeat: z.number().int().min(0).default(30000),
      reconnectDelay: z.number().int().min(100).default(3000),
    })
    .default({
      mode: 'ws',
      url: 'ws://127.0.0.1:3001/',
      token: '',
      port: 8090,
      path: '/ws',
      heartbeat: 30000,
      reconnectDelay: 3000,
    }),

  /** 在线更新 */
  update: z
    .object({
      /** 更新来源：auto 自动切换 / direct 直连 / mirror 指定镜像 */
      source: z.enum(['auto', 'direct', 'mirror']).default('auto'),
      /** source = mirror 时使用的镜像前缀 */
      mirror: z.string().default(''),
      /** 镜像前缀列表（空字符串表示直连） */
      mirrors: z.array(z.string()).default(DEFAULT_MIRRORS),
    })
    .default({ source: 'auto', mirror: '', mirrors: DEFAULT_MIRRORS }),

  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  logMaxEntries: z.number().int().min(10).max(100000).default(500),
});

export type Config = z.infer<typeof ConfigSchema>;

export interface ConfigStore {
  config: Config;
  file: string;
  save(): void;
}

/** scrypt 哈希（64 字节 hex） */
export function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

/** 生成随机盐 */
export function makeSalt(): string {
  return crypto.randomBytes(16).toString('hex');
}

/** 校验口令（恒定时间比较） */
export function verifyPassword(password: string, hash: string, salt: string): boolean {
  if (!hash || !salt) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** 生成随机口令明文（用于首次启动/轮换） */
export function generatePassword(): string {
  return crypto.randomBytes(12).toString('base64url');
}

/** 读取配置；文件不存在时用默认值创建 */
export function loadConfig(rootDir: string): ConfigStore {
  const dir = path.join(rootDir, 'config');
  const file = path.join(dir, 'config.json');
  fs.mkdirSync(dir, { recursive: true });

  let raw: unknown = {};
  if (fs.existsSync(file)) {
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      raw = {};
    }
  }

  const parsed = ConfigSchema.safeParse(raw);
  const config = parsed.success ? parsed.data : ConfigSchema.parse({});

  // 旧版迁移：server.authToken（明文）→ passwordHash
  const legacyToken = (raw as { server?: { authToken?: unknown } } | null)?.server?.authToken;
  if (typeof legacyToken === 'string' && legacyToken && !config.server.passwordHash) {
    const salt = makeSalt();
    config.server.passwordHash = hashPassword(legacyToken, salt);
    config.server.passwordSalt = salt;
    config.server.passwordIsDefault = true;
  }

  const store: ConfigStore = {
    config,
    file,
    save() {
      fs.writeFileSync(file, JSON.stringify(store.config, null, 2), 'utf8');
    },
  };

  if (!parsed.success) {
    if (fs.existsSync(file)) {
      try {
        fs.copyFileSync(file, `${file}.bak`);
      } catch {
        // ignore
      }
    }
  }
  store.save();
  return store;
}
