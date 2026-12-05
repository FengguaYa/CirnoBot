/**
 * 日志
 *
 * 与旧版的关键区别：子日志器不再向父级注册事件监听（旧版每次 reload 泄漏一个
 * listener，父级 listeners 只增不减）。这里子日志器直接共享父级的环形缓冲与订阅集合。
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

import type { LogFileWriter } from './log-file.js';

export interface LogEntry {
  ts: number;
  time: string;
  level: LogLevel;
  scope: string;
  msg: string;
}

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const LEVEL_NAME: Record<LogLevel, string> = { debug: 'DEBUG', info: 'INFO', warn: 'WARN', error: 'ERROR' };

/** 单条日志最大字符数，防止插件打印巨量对象撑爆缓冲 */
const MAX_MSG_LEN = 4096;

function capMsg(s: string): string {
  if (s.length <= MAX_MSG_LEN) return s;
  return `${s.slice(0, MAX_MSG_LEN)}…[已截断，原长 ${s.length}]`;
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    const s = JSON.stringify(value);
    return s === undefined ? String(value) : s;
  } catch {
    return String(value);
  }
}

interface SharedState {
  ring: LogEntry[];
  ringMax: number;
  subscribers: Set<(entry: LogEntry) => void>;
  fileWriter: LogFileWriter | null;
}

export class Logger {
  level: LogLevel;
  readonly scope: string;
  private state: SharedState;
  /** 是否输出到控制台（子日志器默认跟随根配置） */
  console: boolean;

  constructor(options: { level?: LogLevel; ringMax?: number; scope?: string } = {}) {
    this.level = options.level ?? 'info';
    this.scope = options.scope ?? '';
    this.console = true;
    this.state = {
      ring: [],
      ringMax: options.ringMax ?? 500,
      subscribers: new Set(),
      fileWriter: null,
    };
  }

  /** 挂载日志文件写入器（全量日志落盘，与 console 级别无关） */
  setFileWriter(writer: LogFileWriter | null): void {
    this.state.fileWriter = writer;
  }

  /** 派生带 scope 的子日志器（共享同一份缓冲与订阅者） */
  child(scope: string): Logger {
    const child = new Logger({ scope });
    child.level = this.level;
    child.console = this.console;
    child.state = this.state;
    return child;
  }

  /**
   * 清空日志：内存环形缓冲 + 磁盘日志文件
   * @returns 删除的日志文件数量
   */
  clear(): { files: number } {
    this.state.ring.length = 0;
    let files = 0;
    if (this.state.fileWriter) {
      try {
        files = this.state.fileWriter.clearAll();
      } catch {
        // 文件清理失败不影响内存清理
      }
    }
    return { files };
  }

  get ring(): readonly LogEntry[] {
    return this.state.ring;
  }

  set ringMax(n: number) {
    this.state.ringMax = Math.max(1, Math.floor(n));
    this.trim();
  }

  /** 订阅新日志（SSE 使用），返回取消订阅函数 */
  subscribe(fn: (entry: LogEntry) => void): () => void {
    this.state.subscribers.add(fn);
    return () => this.state.subscribers.delete(fn);
  }

  private trim(): void {
    const { ring, ringMax } = this.state;
    if (ring.length > ringMax) ring.splice(0, ring.length - ringMax);
  }

  private write(level: LogLevel, args: unknown[]): LogEntry {
    const now = new Date();
    const entry: LogEntry = {
      ts: now.getTime(),
      time: now.toTimeString().slice(0, 8),
      level,
      scope: this.scope,
      msg: capMsg(args.map(stringify).join(' ')),
    };

    this.state.ring.push(entry);
    this.trim();

    const line = `[${entry.time}] [${LEVEL_NAME[level]}${this.scope ? `][${this.scope}` : ''}] ${entry.msg}`;

    // 文件全量落盘（按天分文件 + 配额清理）
    if (this.state.fileWriter) {
      try {
        this.state.fileWriter.write(line);
      } catch {
        // 日志写盘失败不影响主流程
      }
    }

    if (LEVEL_RANK[level] >= LEVEL_RANK[this.level] && this.console) {
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    }

    for (const fn of this.state.subscribers) {
      try {
        fn(entry);
      } catch {
        // 订阅者异常不影响其它订阅者
      }
    }
    return entry;
  }

  debug(...args: unknown[]): void {
    this.write('debug', args);
  }
  info(...args: unknown[]): void {
    this.write('info', args);
  }
  warn(...args: unknown[]): void {
    this.write('warn', args);
  }
  error(...args: unknown[]): void {
    this.write('error', args);
  }
}

/** 全局根日志器 */
export const rootLogger = new Logger();
