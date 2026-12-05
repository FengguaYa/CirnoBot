/**
 * 在线更新检查
 *
 * 从 GitHub Release 读取版本信息，支持直连与多个加速镜像。
 * 镜像的用法与 SnowLuma 一致：把原始 GitHub 地址直接拼在镜像前缀后面。
 *
 * 仓库没有 Release 时自动退化为读取 Tags。
 * 多个源并发尝试，取最快成功的那个（避免串行等待）。
 */

export const REPO = 'FengguaYa/CirnoBot';
export const ASSET_NAME = 'CirnoBot.zip';
export const RELEASES_PER_PAGE = 10;

import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

/** 内置镜像（prefix 为空表示直连） */
export const DEFAULT_MIRRORS: string[] = [
  '',
  'https://gh-proxy.com',
  'https://github.moeyy.xyz',
  'https://mirror.ghproxy.com',
  'https://ghfast.top',
  'https://ghproxy.net',
  'https://x.haod.me',
];

export type UpdateSource = 'auto' | 'direct' | 'mirror';

export interface ReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface ReleaseInfo {
  tag: string;
  name: string;
  publishedAt: string;
  body: string;
  prerelease: boolean;
  htmlUrl: string;
  assets: ReleaseAsset[];
}

export interface CheckUpdateOptions {
  currentVersion: string;
  source: UpdateSource;
  /** source = mirror 时指定的镜像前缀 */
  mirror?: string;
  /** 候选镜像列表（prefix 数组） */
  mirrors?: string[];
  timeoutMs?: number;
}

export interface CheckUpdateResult {
  ok: boolean;
  current: string;
  latest: string;
  hasUpdate: boolean;
  /** 实际成功的来源（域名或「直连」） */
  source: string;
  releases: ReleaseInfo[];
  error?: string;
  checkedAt: number;
}

/** 把原始 GitHub 地址套到镜像前缀后面 */
export function viaMirror(prefix: string, originalUrl: string): string {
  if (!prefix) return originalUrl;
  return `${prefix.replace(/\/+$/, '')}/${originalUrl}`;
}

/** 镜像显示名 */
export function mirrorName(prefix: string): string {
  if (!prefix) return '直连';
  try {
    return new URL(prefix).hostname;
  } catch {
    return prefix;
  }
}

function parseVersion(version: string): number[] {
  return version
    .replace(/^v/i, '')
    .split(/[.\-+]/)
    .map((part) => Number.parseInt(part, 10) || 0);
}

/** a 是否比 b 新 */
export function isNewerVersion(a: string, b: string): boolean {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

function normalizeRelease(raw: Record<string, unknown>): ReleaseInfo | null {
  const tag = typeof raw['tag_name'] === 'string' ? raw['tag_name'] : '';
  if (!tag) return null;

  const assetsRaw = Array.isArray(raw['assets']) ? (raw['assets'] as Array<Record<string, unknown>>) : [];
  const assets: ReleaseAsset[] = assetsRaw
    .map((a) => ({
      name: typeof a['name'] === 'string' ? a['name'] : '',
      size: typeof a['size'] === 'number' ? a['size'] : 0,
      downloadUrl: typeof a['browser_download_url'] === 'string' ? a['browser_download_url'] : '',
    }))
    .filter((a) => a.name);

  return {
    tag,
    name: typeof raw['name'] === 'string' && raw['name'] ? raw['name'] : tag,
    publishedAt: typeof raw['published_at'] === 'string' ? raw['published_at'] : '',
    body: typeof raw['body'] === 'string' ? raw['body'] : '',
    prerelease: raw['prerelease'] === true,
    htmlUrl:
      typeof raw['html_url'] === 'string' ? raw['html_url'] : `https://github.com/${REPO}/releases/tag/${tag}`,
    assets,
  };
}

/** tags 接口退化为 ReleaseInfo */
function normalizeTag(raw: Record<string, unknown>): ReleaseInfo | null {
  const name = typeof raw['name'] === 'string' ? raw['name'] : '';
  if (!name) return null;
  return {
    tag: name,
    name,
    publishedAt: '',
    body: '',
    prerelease: false,
    htmlUrl: `https://github.com/${REPO}/releases/tag/${name}`,
    assets: [],
  };
}

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'CirnoBot-Update-Checker',
        Accept: 'application/vnd.github+json',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 从某个源拉取版本列表（Release 优先，空则退化为 Tag） */
async function fetchFromMirror(prefix: string, timeoutMs: number): Promise<ReleaseInfo[]> {
  const releasesUrl = viaMirror(
    prefix,
    `https://api.github.com/repos/${REPO}/releases?per_page=${RELEASES_PER_PAGE}`,
  );
  const raw = await fetchJson(releasesUrl, timeoutMs);
  let list = Array.isArray(raw)
    ? (raw as Array<Record<string, unknown>>).map(normalizeRelease).filter((r): r is ReleaseInfo => r !== null)
    : [];

  if (list.length === 0) {
    const tagsUrl = viaMirror(prefix, `https://api.github.com/repos/${REPO}/tags?per_page=${RELEASES_PER_PAGE}`);
    const rawTags = await fetchJson(tagsUrl, timeoutMs);
    list = Array.isArray(rawTags)
      ? (rawTags as Array<Record<string, unknown>>).map(normalizeTag).filter((r): r is ReleaseInfo => r !== null)
      : [];
  }

  if (list.length === 0) {
    throw new Error('仓库暂未发布任何 Release 或 Tag（可先在 GitHub 上创建 Release）');
  }
  return list;
}

/** 按来源选出要尝试的镜像前缀 */
export function candidateMirrors(options: CheckUpdateOptions): string[] {
  const mirrors = options.mirrors && options.mirrors.length > 0 ? options.mirrors : DEFAULT_MIRRORS;
  if (options.source === 'direct') return [''];
  if (options.source === 'mirror') {
    const target = options.mirror ?? '';
    return [target];
  }
  return mirrors;
}

/**
 * 检查更新：所有候选源并发尝试，取最先成功的一个
 */
export async function checkUpdate(options: CheckUpdateOptions): Promise<CheckUpdateResult> {
  const current = options.currentVersion;
  const timeoutMs = options.timeoutMs ?? 6000;
  const candidates = candidateMirrors(options).filter((v, i, arr) => arr.indexOf(v) === i);

  const attempts = candidates.map(async (prefix) => {
    const releases = await fetchFromMirror(prefix, timeoutMs);
    return { prefix, releases };
  });

  try {
    const winner = await Promise.any(attempts);
    const latest = winner.releases[0]?.tag ?? current;
    return {
      ok: true,
      current,
      latest,
      hasUpdate: isNewerVersion(latest, current),
      source: mirrorName(winner.prefix),
      releases: winner.releases,
      checkedAt: Date.now(),
    };
  } catch (err) {
    const errors = ((err as AggregateError)?.errors ?? []) as Error[];
    const detail = errors
      .map((e) => (e?.name === 'AbortError' ? '超时' : e?.message ?? String(e)))
      .filter(Boolean);
    const unique = [...new Set(detail)];
    return {
      ok: false,
      current,
      latest: current,
      hasUpdate: false,
      source: '',
      releases: [],
      error: unique.length ? `所有更新源均失败：${unique.join('；')}` : '没有可用的更新源',
      checkedAt: Date.now(),
    };
  }
}

// ---------- 下载与安装 ----------

export interface DownloadUpdateOptions {
  release: ReleaseInfo;
  /** 候选镜像前缀 */
  mirrors: string[];
  /** 下载缓存目录 */
  cacheDir: string;
  timeoutMs?: number;
}

export interface DownloadResult {
  path: string;
  size: number;
  mirror: string;
}

/** 下载 Release 附带的更新包（自动尝试镜像） */
export async function downloadUpdate(options: DownloadUpdateOptions): Promise<DownloadResult> {
  const asset =
    options.release.assets.find((a) => a.name === ASSET_NAME) ??
    options.release.assets.find((a) => a.name.toLowerCase().endsWith('.zip')) ??
    options.release.assets[0];

  if (!asset || !asset.downloadUrl) {
    throw new Error(`版本 ${options.release.tag} 没有附带可下载的压缩包`);
  }

  fs.mkdirSync(options.cacheDir, { recursive: true });
  const target = path.join(options.cacheDir, ASSET_NAME);

  const candidates = ['', ...options.mirrors.filter(Boolean)];
  const errors: string[] = [];

  for (const prefix of candidates) {
    const url = viaMirror(prefix, asset.downloadUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'CirnoBot-Updater' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0) throw new Error('下载内容为空');
      fs.writeFileSync(target, buffer);
      return { path: target, size: buffer.length, mirror: mirrorName(prefix) };
    } catch (err) {
      const message = (err as Error)?.name === 'AbortError' ? '超时' : (err as Error)?.message ?? String(err);
      errors.push(`${mirrorName(prefix)}: ${message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`下载更新包失败：${[...new Set(errors)].join('；')}`);
}

export interface ApplyUpdateOptions {
  zipPath: string;
  rootDir: string;
  /** 备份目录名用的时间戳 */
  timestamp?: number;
}

export interface ApplyResult {
  updated: number;
  skipped: number;
  backupDir: string;
}

/** 更新时保留的路径（用户数据与运行环境） */
const KEEP_PREFIXES = [
  'config/',
  'logs/',
  '.git/',
  '.tmp/',
  'backup/',
  'node_modules/',
  'webui/node_modules/',
];

function shouldKeep(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/');

  if (KEEP_PREFIXES.some((prefix) => norm === prefix.slice(0, -1) || norm.startsWith(prefix))) {
    return true;
  }

  // plugins/ 下只允许内置适配器被更新，用户自己的插件原样保留
  if (norm.startsWith('plugins/')) {
    return !norm.startsWith('plugins/adapter-onebot11/');
  }

  return false;
}

/**
 * 应用更新包：解压并覆盖项目文件（保留配置/日志/用户插件），被覆盖的文件先备份。
 */
export async function applyUpdate(options: ApplyUpdateOptions): Promise<ApplyResult> {
  if (!fs.existsSync(options.zipPath)) throw new Error('更新包不存在，请先下载');

  let zip: AdmZip;
  try {
    zip = new AdmZip(options.zipPath);
  } catch (err) {
    throw new Error(`更新包损坏: ${(err as Error).message}`);
  }

  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  if (entries.length === 0) throw new Error('更新包为空');

  const rootDir = path.resolve(options.rootDir);
  const backupDir = path.join(rootDir, 'backup', `update_${options.timestamp ?? Date.now()}`);
  fs.mkdirSync(backupDir, { recursive: true });

  let updated = 0;
  let skipped = 0;

  for (const entry of entries) {
    const rel = entry.entryName.replace(/\\/g, '/');
    if (!rel) continue;

    const parts = rel.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some((p) => p === '..' || p === '.')) continue;

    if (shouldKeep(rel)) {
      skipped++;
      continue;
    }

    const target = path.resolve(rootDir, ...parts);
    if (!target.startsWith(rootDir + path.sep)) continue;

    // 覆盖前备份原文件
    if (fs.existsSync(target)) {
      const backupPath = path.join(backupDir, ...parts);
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      try {
        fs.copyFileSync(target, backupPath);
      } catch {
        // 备份失败不阻断更新
      }
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.getData());
    updated++;
  }

  return { updated, skipped, backupDir };
}
