/**
 * 日志文件落盘
 *
 * 参考 SnowLuma 的策略：
 *   - 按天分文件：cirnobot-YYYY-MM-DD.log（同日超出单文件上限则 .1 .2 轮转）
 *   - 单文件上限（默认 50MB）
 *   - 总量上限（默认 1GB），超出时从最旧的「已关闭」文件开始删
 *   - 保留天数（默认 7 天），过期即删
 */

import fs from 'node:fs';
import path from 'node:path';

export interface LogFileOptions {
  dir: string;
  /** 文件前缀，默认 cirnobot- */
  prefix?: string;
  /** 单文件上限（字节），默认 50MB */
  maxFileBytes?: number;
  /** 总量上限（字节），默认 1GB */
  maxTotalBytes?: number;
  /** 保留天数，0 = 不按时间清理，默认 7 */
  retainDays?: number;
}

interface ManagedFile {
  path: string;
  bytes: number;
  mtimeMs: number;
  date: string;
}

const MB = 1024 * 1024;

function dateString(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class LogFileWriter {
  private dir: string;
  private prefix: string;
  private maxFileBytes: number;
  private maxTotalBytes: number;
  private retainDays: number;
  private currentDate = '';
  private currentPath = '';
  private currentBytes = 0;
  private lastMaintain = 0;
  private failed = false;

  constructor(options: LogFileOptions) {
    this.dir = path.resolve(options.dir);
    this.prefix = options.prefix ?? 'cirnobot-';
    this.maxFileBytes = options.maxFileBytes ?? 50 * MB;
    this.maxTotalBytes = options.maxTotalBytes ?? 1024 * MB;
    this.retainDays = options.retainDays ?? 7;
    fs.mkdirSync(this.dir, { recursive: true });
    this.resumeToday();
    this.maintain(true);
  }

  /** 启动时复用当天最后一个未超限的文件，避免每次重启都产生新碎片 */
  private resumeToday(): void {
    const today = dateString();
    const base = path.join(this.dir, `${this.prefix}${today}.log`);
    this.currentDate = today;

    if (!fs.existsSync(base)) {
      this.currentPath = base;
      this.currentBytes = 0;
      return;
    }

    let last = base;
    let index = 0;
    for (;;) {
      const next = path.join(this.dir, `${this.prefix}${today}.${index + 1}.log`);
      if (!fs.existsSync(next)) break;
      index++;
      last = next;
    }

    try {
      const size = fs.statSync(last).size;
      if (size < this.maxFileBytes) {
        this.currentPath = last;
        this.currentBytes = size;
        return;
      }
    } catch {
      // ignore
    }
    // 当天最后一个文件已满：新建编号
    this.openForDate(today);
  }

  /** 写一行（自动补时间/换行由调用方负责） */
  write(line: string): void {
    if (this.failed) return;
    try {
      this.rollIfNeeded();
      fs.appendFileSync(this.currentPath, line.endsWith('\n') ? line : `${line}\n`, 'utf8');
      this.currentBytes += Buffer.byteLength(line, 'utf8') + 1;

      // 每 5 分钟做一次配额维护
      if (Date.now() - this.lastMaintain > 5 * 60 * 1000) {
        this.lastMaintain = Date.now();
        this.maintain(false);
      }
    } catch {
      // 磁盘满/无权限：静默降级，不因日志失败影响主流程
      this.failed = true;
    }
  }

  /** 当前日志目录 */
  get directory(): string {
    return this.dir;
  }

  status(): { dir: string; files: number; totalMB: number; currentFile: string } {
    const files = this.listFiles();
    return {
      dir: this.dir,
      files: files.length,
      totalMB: Math.round((files.reduce((s, f) => s + f.bytes, 0) / MB) * 10) / 10,
      currentFile: this.currentPath,
    };
  }

  /**
   * 删除全部日志文件并重置写入目标
   * @returns 删除的文件数量
   */
  clearAll(): number {
    const files = this.listFiles();
    let removed = 0;
    for (const file of files) {
      if (this.remove(file)) removed++;
    }
    // 重置当前文件，下次写入时重新创建
    this.currentPath = '';
    this.currentBytes = 0;
    this.currentDate = '';
    return removed;
  }

  // ---------- 内部 ----------

  private rollIfNeeded(): void {
    const today = dateString();
    if (today !== this.currentDate || !this.currentPath) {
      this.openForDate(today);
      return;
    }
    if (this.currentBytes >= this.maxFileBytes) {
      this.openForDate(today); // 同一天续编号
    }
  }

  private openForDate(date: string): void {
    this.currentDate = date;
    // 找出该日期已存在的最大编号
    let index = 0;
    let candidate = path.join(this.dir, `${this.prefix}${date}.log`);
    while (fs.existsSync(candidate)) {
      index++;
      candidate = path.join(this.dir, `${this.prefix}${date}.${index}.log`);
    }
    this.currentPath = candidate;
    this.currentBytes = 0;
  }

  private listFiles(): ManagedFile[] {
    const out: ManagedFile[] = [];
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return out;
    }
    const re = new RegExp(`^${this.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d{4}-\\d{2}-\\d{2})(?:\\.(\\d+))?\\.log$`);
    for (const name of names) {
      const m = re.exec(name);
      if (!m) continue;
      const full = path.join(this.dir, name);
      try {
        const stat = fs.statSync(full);
        out.push({ path: full, bytes: stat.size, mtimeMs: stat.mtimeMs, date: m[1] ?? '' });
      } catch {
        // ignore
      }
    }
    return out;
  }

  /** 清理过期文件 + 保证总容量不超限 */
  maintain(initial: boolean): void {
    this.lastMaintain = Date.now();
    let files = this.listFiles();

    // 1) 过期清理
    if (this.retainDays > 0) {
      const cutoff = Date.now() - this.retainDays * 24 * 60 * 60 * 1000;
      for (const file of files) {
        if (file.path === this.currentPath) continue;
        const t = new Date(`${file.date}T00:00:00`).getTime();
        if (Number.isFinite(t) && t < cutoff) this.remove(file);
      }
      files = this.listFiles();
    }

    // 2) 总量清理（从最旧的已关闭文件开始）
    let total = files.reduce((s, f) => s + f.bytes, 0);
    if (total > this.maxTotalBytes) {
      const candidates = files
        .filter((f) => f.path !== this.currentPath)
        .sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const file of candidates) {
        if (total <= this.maxTotalBytes) break;
        if (this.remove(file)) total -= file.bytes;
      }
    }

    if (initial) {
      // 启动时把当天文件的大小接上，避免重复轮转
      try {
        if (fs.existsSync(this.currentPath)) this.currentBytes = fs.statSync(this.currentPath).size;
      } catch {
        // ignore
      }
    }
  }

  private remove(file: ManagedFile): boolean {
    try {
      fs.unlinkSync(file.path);
      return true;
    } catch {
      return false;
    }
  }
}
