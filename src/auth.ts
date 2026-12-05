/**
 * 认证服务
 *
 * 两种身份：
 *   - admin：用网页端口令登录，拥有全部权限
 *   - user ：用 QQ 号 + 一次性验证码登录，只能访问标记为 user 的插件页面/接口
 *
 * 口令以 scrypt 哈希存储；自动生成的默认口令在下次启动时轮换（用户没改过就换新）。
 */

import crypto from 'node:crypto';
import { generatePassword, hashPassword, makeSalt, verifyPassword as checkPassword } from './config.js';
import type { ConfigStore } from './config.js';
import type { Logger } from './logger.js';

export type Role = 'admin' | 'user';

/**
 * 口令强度校验：8-16 位，且必须同时包含大写字母、小写字母、数字、特殊符号
 */
export function checkPasswordStrength(password: string): { ok: boolean; message: string } {
  if (password.length < 8 || password.length > 16) {
    return { ok: false, message: '口令长度需为 8-16 位' };
  }
  if (!/[a-z]/.test(password)) return { ok: false, message: '需要包含小写字母' };
  if (!/[A-Z]/.test(password)) return { ok: false, message: '需要包含大写字母' };
  if (!/[0-9]/.test(password)) return { ok: false, message: '需要包含数字' };
  if (!/[^A-Za-z0-9]/.test(password)) return { ok: false, message: '需要包含特殊符号（如 !@#$%^&*）' };
  return { ok: true, message: '' };
}

export interface Session {
  token: string;
  role: Role;
  /** 普通用户的 QQ 号 */
  userId?: string;
  /** 显示名 */
  name?: string;
  createdAt: number;
  expiresAt: number;
}

interface PendingCode {
  qq: string;
  code: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

export interface AuthOptions {
  config: ConfigStore;
  logger: Logger;
  /** 通过机器人把验证码发给指定 QQ；未连接时抛错 */
  sendCode: (qq: string, code: string) => Promise<void>;
}

export class AuthService {
  private config: ConfigStore;
  private logger: Logger;
  private sendCodeFn: (qq: string, code: string) => Promise<void>;
  private sessions = new Map<string, Session>();
  private codes = new Map<string, PendingCode>();

  constructor(options: AuthOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.sendCodeFn = options.sendCode;
  }

  // ---------- EULA ----------

  get eulaAccepted(): boolean {
    return this.config.config.server.eulaAccepted;
  }

  acceptEula(): void {
    this.config.config.server.eulaAccepted = true;
    this.config.save();
  }

  // ---------- 口令 ----------

  verifyPassword(password: string): boolean {
    const { passwordHash, passwordSalt } = this.config.config.server;
    return checkPassword(password, passwordHash, passwordSalt);
  }

  /** 修改口令：必须验证原口令 */
  changePassword(oldPassword: string, newPassword: string): void {
    if (!this.verifyPassword(oldPassword)) throw new Error('原口令错误');

    const strength = checkPasswordStrength(newPassword);
    if (!strength.ok) throw new Error(strength.message);
    if (this.verifyPassword(newPassword)) throw new Error('新口令不能与原口令相同');

    const salt = makeSalt();
    this.config.config.server.passwordSalt = salt;
    this.config.config.server.passwordHash = hashPassword(newPassword, salt);
    this.config.config.server.passwordIsDefault = false;
    this.config.save();
    this.logger.info('网页端口令已更新');
  }

  /**
   * 启动时调用：若仍是自动生成的默认口令，则轮换成新口令。
   * 这样「没改过默认口令」的部署不会长期暴露同一个口令。
   * @returns 新口令明文（需要打印到日志），未轮换则返回 null
   */
  rotateDefaultPassword(): string | null {
    const server = this.config.config.server;
    if (!server.passwordIsDefault) return null;

    const password = generatePassword();
    const salt = makeSalt();
    server.passwordSalt = salt;
    server.passwordHash = hashPassword(password, salt);
    server.passwordIsDefault = true;
    this.config.save();
    return password;
  }

  // ---------- 管理员登录 ----------

  loginAdmin(password: string): Session {
    if (!this.verifyPassword(password)) throw new Error('口令错误');
    return this.createSession({ role: 'admin' });
  }

  // ---------- 普通用户登录（QQ 验证码） ----------

  get userLoginEnabled(): boolean {
    return this.config.config.auth.userLogin;
  }

  /** 请求验证码：通过机器人私聊发送 */
  async requestUserCode(qq: string): Promise<{ ttl: number }> {
    if (!/^\d{5,12}$/.test(qq)) throw new Error('QQ 号格式不正确');

    const now = Date.now();
    const existing = this.codes.get(qq);
    if (existing && now - existing.lastSentAt < 60_000) {
      const wait = Math.ceil((60_000 - (now - existing.lastSentAt)) / 1000);
      throw new Error(`请求过于频繁，请 ${wait} 秒后再试`);
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const ttl = this.config.config.auth.codeTtlSeconds;

    await this.sendCodeFn(qq, code);

    this.codes.set(qq, {
      qq,
      code,
      expiresAt: now + ttl * 1000,
      attempts: 0,
      lastSentAt: now,
    });
    this.logger.info(`已向 QQ ${qq} 发送网页端登录验证码`);
    return { ttl };
  }

  /** 用验证码登录 */
  loginWithCode(qq: string, code: string): Session {
    const pending = this.codes.get(String(qq).trim());
    if (!pending) throw new Error('请先获取验证码');
    if (Date.now() > pending.expiresAt) {
      this.codes.delete(pending.qq);
      throw new Error('验证码已过期，请重新获取');
    }
    pending.attempts++;
    if (pending.attempts > 5) {
      this.codes.delete(pending.qq);
      throw new Error('尝试次数过多，请重新获取验证码');
    }
    if (pending.code !== String(code).trim()) throw new Error('验证码错误');

    this.codes.delete(pending.qq);
    return this.createSession({ role: 'user', userId: pending.qq });
  }

  /** 管理员也可以代替普通用户创建会话（调试/授权用） */
  createUserSession(qq: string, name?: string): Session {
    return this.createSession({ role: 'user', userId: qq, ...(name ? { name } : {}) });
  }

  // ---------- 会话 ----------

  private createSession(init: { role: Role; userId?: string; name?: string }): Session {
    const token = crypto.randomBytes(32).toString('base64url');
    const hours = this.config.config.auth.sessionHours;
    const now = Date.now();
    const session: Session = {
      token,
      role: init.role,
      ...(init.userId ? { userId: init.userId } : {}),
      ...(init.name ? { name: init.name } : {}),
      createdAt: now,
      expiresAt: now + hours * 60 * 60 * 1000,
    };
    this.sessions.set(token, session);
    return session;
  }

  get(token: string | undefined): Session | undefined {
    if (!token) return undefined;
    const session = this.sessions.get(token);
    if (!session) return undefined;
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(token);
      return undefined;
    }
    return session;
  }

  logout(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }

  /** 清理过期会话与验证码 */
  cleanup(): void {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (now > session.expiresAt) this.sessions.delete(token);
    }
    for (const [qq, code] of this.codes) {
      if (now > code.expiresAt) this.codes.delete(qq);
    }
  }

  stats(): { sessions: number; pendingCodes: number } {
    return { sessions: this.sessions.size, pendingCodes: this.codes.size };
  }
}
