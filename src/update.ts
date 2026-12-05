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
