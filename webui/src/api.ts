/** 统一 API 客户端：会话 token 管理 + JSON 请求 + 错误处理 */

const TOKEN_KEY = 'cirnobot_token';

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export interface ApiError extends Error {
  status?: number;
  code?: string;
}

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string> | undefined) };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (options.body !== undefined && !isFormData && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
  }

  const res = await fetch(path, { ...options, headers });
  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    clearToken();
  }

  if (!res.ok) {
    const obj = data as { error?: unknown; code?: unknown } | null;
    const err = new Error(
      obj && typeof obj === 'object' && obj.error !== undefined ? String(obj.error) : `请求失败 (${res.status})`,
    ) as ApiError;
    err.status = res.status;
    if (obj && typeof obj === 'object' && typeof obj.code === 'string') err.code = obj.code;
    throw err;
  }

  return data as T;
}

export const post = <T = unknown>(path: string, body?: unknown): Promise<T> =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

// ---------- 认证 ----------

export type Role = 'admin' | 'user';

export interface AuthMe {
  role: Role;
  userId: string | null;
  eulaAccepted: boolean;
  passwordIsDefault: boolean;
  userLoginEnabled: boolean;
  version: string;
}

export interface LoginResult {
  ok: boolean;
  token: string;
  role: Role;
  eulaAccepted: boolean;
  passwordIsDefault: boolean;
}

/** 插件注册的自定义登录方式 */
export interface LoginMethodInfo {
  id: string;
  label: string;
  description: string;
  icon: string;
  fields: ConfigFieldUi[];
  plugin: string;
}

export const auth = {
  login: (password: string) => post<LoginResult>('/api/auth/login', { password }),
  /** 列出插件注册的登录方式（无需登录） */
  loginMethods: () => api<LoginMethodInfo[]>('/api/auth/login-methods'),
  /** 用指定方式登录 */
  loginWithMethod: (id: string, input: Record<string, unknown>) =>
    post<{ ok: boolean; token: string; role: Role; userId: string | null }>(
      `/api/auth/login-method/${encodeURIComponent(id)}`,
      input,
    ),
  me: () => api<AuthMe>('/api/auth/me'),
  status: () => api<{ eulaAccepted: boolean; userLoginEnabled: boolean }>('/api/auth/status'),
  acceptEula: () => post<{ ok: boolean; passwordIsDefault: boolean }>('/api/auth/eula', { accept: true }),
  changePassword: (oldPassword: string, newPassword: string) =>
    post<{ ok: boolean }>('/api/auth/password', { oldPassword, newPassword }),
  logout: () => post<{ ok: boolean }>('/api/auth/logout'),
  eulaText: () => api<string>('/api/auth/eula-text'),
};

// ---------- 类型 ----------

export interface ConfigFieldUi {
  type?: 'text' | 'number' | 'password' | 'textarea' | 'select' | 'switch';
  label?: string;
  placeholder?: string;
  options?: Array<{ label: string; value: string | number }>;
  description?: string;
}

export interface PluginInfo {
  /** 实际名（目录名） */
  name: string;
  /** 显示名（package.json 的 displayName） */
  displayName?: string;
  version: string;
  description: string;
  author?: string;
  tags?: string[];
  status: 'running' | 'disabled' | 'error';
  enabled: boolean;
  error: string | null;
  pageCount: number;
  startedAt: number | null;
  config: Record<string, unknown>;
  configUi?: Record<string, ConfigFieldUi>;
}

export type UiAccess = 'admin' | 'user';

export interface UiPage {
  id: string;
  title: string;
  icon?: string;
  description?: string;
  blocks: UiBlock[];
  plugin: string;
  access?: UiAccess;
}

export interface UiExtension {
  id: string;
  title: string;
  icon?: string;
  html?: string;
  file?: string;
  plugin: string;
  access?: UiAccess;
}

export interface UiSlot {
  name: string;
  content: UiBlock;
  order?: number;
  plugin: string;
  access?: UiAccess;
}

/** 登录页覆盖（插件可修改标题/副标题/logo/提示/页脚） */
export interface UiLoginOverride {
  title?: string;
  subtitle?: string;
  logo?: string;
  hint?: string;
  tip?: string;
  footer?: string;
}

export const uiApi = {
  publicSlots: () => api<UiSlot[]>('/api/ui/public-slots'),
  publicLogin: () => api<UiLoginOverride>('/api/ui/public-login'),
};

export type UiBlock =
  | { type: 'table'; source: string; columns: Array<{ key: string; label: string; width?: number }>; emptyText?: string }
  | {
      type: 'form';
      action: string;
      title?: string;
      submitText?: string;
      fields: Array<{
        key: string;
        label: string;
        type: 'text' | 'number' | 'password' | 'textarea' | 'select' | 'switch' | 'tags';
        default?: unknown;
        placeholder?: string;
        options?: Array<{ label: string; value: string | number }>;
        required?: boolean;
      }>;
    }
  | { type: 'stats'; items: Array<{ label: string; value: string | number }> }
  | { type: 'text'; content: string }
  | { type: 'html'; content: string }
  | {
      type: 'actions';
      buttons: Array<{ label: string; action: string; method?: 'POST' | 'GET'; variant?: 'primary' | 'danger' | 'default' }>;
    };

export interface LogEntry {
  ts: number;
  time: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  scope: string;
  msg: string;
}

export interface StatusInfo {
  name: string;
  version: string;
  uptime: number;
  adapters: Array<{ platform: string; connected: boolean }>;
  stats: { events: number; messages: number; commands: number; startedAt: number };
  middleware: number;
  services: number;
}

// ---------- 在线更新 ----------

export type UpdateSource = 'auto' | 'direct' | 'mirror';

export interface UpdateMirror {
  prefix: string;
  name: string;
}

export interface UpdateConfig {
  source: UpdateSource;
  mirror: string;
  mirrors: UpdateMirror[];
  repo: string;
  current: string;
}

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

export interface UpdateCheckResult {
  ok: boolean;
  current: string;
  latest: string;
  hasUpdate: boolean;
  source: string;
  releases: ReleaseInfo[];
  error?: string;
  checkedAt: number;
}

export const updateApi = {
  config: () => api<UpdateConfig>('/api/update/config'),
  saveConfig: (patch: { source?: UpdateSource; mirror?: string; mirrors?: string[] }) =>
    post<{ ok: boolean }>('/api/update/config', patch),
  check: (source?: UpdateSource, mirror?: string) => {
    const params = new URLSearchParams();
    if (source) params.set('source', source);
    if (mirror) params.set('mirror', mirror);
    const qs = params.toString();
    return api<UpdateCheckResult>(`/api/update/check${qs ? `?${qs}` : ''}`);
  },
  /** 下载更新包（不安装） */
  download: (tag?: string) =>
    post<{ ok: boolean; tag: string; path: string; size: number; mirror: string }>('/api/update/download', {
      tag,
    }),
  /** 下载并应用更新（覆盖程序文件，保留配置/日志/用户插件） */
  apply: (tag?: string) =>
    post<{
      ok: boolean;
      tag: string;
      updated: number;
      skipped: number;
      backupDir: string;
      needRestart: boolean;
    }>('/api/update/apply', { tag }),
};
