/**
 * 插件 UI 协议
 *
 * 三种扩展方式，含义不同，不要混用：
 *
 *   1. page      声明式页面：插件描述「表格 + 表单」，前端统一渲染（推荐）
 *   2. extension 扩展页面：插件提供自己的整页 HTML，前端用 iframe 承载（旧 NapCat 的「扩展页」）
 *   3. slot      UI 注入：把内容插进 WebUI 的既有位置（登录页、顶栏、侧栏底部…）
 */

export type UiAccess = 'admin' | 'user';

/**
 * UI 可见性条件
 *
 * 比 `access` 更细：可以按角色、按具体用户（QQ 号）过滤。
 * 例如「只有用 QQ 登录的 12345 才能看到这个页面」。
 */
export interface UiWhen {
  /** 角色要求；admin 始终可见 user 的内容 */
  role?: UiAccess;
  /** 仅这些用户可见（普通用户的 QQ 号） */
  userIds?: string[];
  /** 排除这些用户 */
  excludeUserIds?: string[];
}

/** 当前会话（UI 过滤与接口鉴权用） */
export interface UiSession {
  role: UiAccess;
  /** 普通用户的 QQ 号 */
  userId?: string;
}

/**
 * 自定义登录方式
 *
 * 插件注册后，登录页会出现对应的入口；提交后由插件校验并创建会话。
 *
 * @example
 * ctx.ui.loginMethod({
 *   id: 'qq',
 *   label: '用 QQ 号登录',
 *   fields: [{ key: 'qq', label: 'QQ 号', type: 'text', required: true }],
 *   handle: async ({ qq }) => {
 *     if (!isFriend(qq)) throw new Error('请先添加机器人为好友')
 *     return { token: ctx.auth.createUserSession(qq).token }
 *   },
 * })
 */
export interface UiLoginMethod {
  id: string;
  label: string;
  description?: string;
  /** emoji 或图标 */
  icon?: string;
  /** 表单字段 */
  fields: UiField[];
  /** 提交处理：校验通过后返回会话 token */
  handle: (input: Record<string, unknown>) => Promise<{ token: string }> | { token: string };
}

export interface RegisteredLoginMethod extends UiLoginMethod {
  plugin: string;
}

/**
 * 接口访问级别
 * - admin  仅管理员（默认）
 * - user   管理员 + 已登录的普通用户
 * - public 无需登录（用于插件自定义登录、验证码等）
 */
export type ApiAccess = UiAccess | 'public';

export type UiFieldType = 'text' | 'number' | 'password' | 'textarea' | 'select' | 'switch' | 'tags';

export interface UiField {
  key: string;
  label: string;
  type: UiFieldType;
  default?: unknown;
  placeholder?: string;
  options?: Array<{ label: string; value: string | number }>;
  required?: boolean;
}

export interface UiColumn {
  key: string;
  label: string;
  width?: number;
}

export type UiBlock =
  | { type: 'table'; source: string; columns: UiColumn[]; emptyText?: string }
  | { type: 'form'; fields: UiField[]; action: string; submitText?: string; title?: string }
  | { type: 'stats'; items: Array<{ label: string; value: string | number }> }
  | { type: 'text'; content: string }
  | { type: 'html'; content: string }
  | {
      type: 'actions';
      buttons: Array<{
        label: string;
        action: string;
        method?: 'POST' | 'GET';
        variant?: 'primary' | 'danger' | 'default';
      }>;
    };

/** 声明式页面 */
export interface UiPage {
  id: string;
  title: string;
  icon?: string;
  description?: string;
  blocks: UiBlock[];
  /** 访问权限，默认 admin；设为 user 则普通用户登录后也能看到 */
  access?: UiAccess;
  /** 更细的可见性条件（优先于 access） */
  when?: UiWhen;
}

/** 已注册页面（带归属） */
export interface RegisteredPage extends UiPage {
  plugin: string;
}

/**
 * 扩展页面：插件自带整页 HTML
 * 与 page 的区别：page 由框架渲染、风格统一；extension 是插件的「独立小应用」。
 */
export interface UiExtension {
  id: string;
  title: string;
  icon?: string;
  /** 内联 HTML（简单场景） */
  html?: string;
  /** 或者相对插件目录的 HTML 文件路径，由后端读取后返回 */
  file?: string;
  /**
   * 或者相对插件目录的静态资源目录（插件自己的完整 WebUI）
   * 挂载到 /ext/<插件名>/<id>/ ，支持多文件、JS、CSS、SPA
   */
  dir?: string;
  access?: UiAccess;
  /** 更细的可见性条件 */
  when?: UiWhen;
}

export interface RegisteredExtension extends UiExtension {
  plugin: string;
}

/**
 * 可被插件隐藏的 WebUI 元素
 *
 * 插件通过 `ctx.ui.hide('login.footer')` 让某个元素消失。
 * 用语义化 ID 而不是 CSS 选择器，避免样式变化导致插件失效。
 */
export type UiElementId =
  /** 侧栏顶部品牌区 */
  | 'layout.brand'
  /** 顶栏连接状态 */
  | 'layout.header.connection'
  /** 顶栏事件/命令统计 */
  | 'layout.header.stats'
  /** 顶栏 GitHub 按钮 */
  | 'layout.header.github'
  /** 顶栏主题切换按钮 */
  | 'layout.header.theme'
  /** 登录页品牌区（logo + 标题） */
  | 'login.brand'
  /** 登录页「请输入访问口令」提示 */
  | 'login.hint'
  /** 登录页页脚版权 */
  | 'login.footer'
  /** 插件页搜索框 */
  | 'plugins.toolbar.search'
  /** 插件页「导入插件」按钮 */
  | 'plugins.toolbar.import'
  /** 插件页「刷新」按钮 */
  | 'plugins.toolbar.refresh';

/**
 * 登录页覆盖 —— 插件可以修改登录页内容（不只是往里塞东西）
 * 后注册的插件覆盖先注册的字段。
 */
export interface UiLoginOverride {
  /** 品牌名 */
  title?: string;
  /** 品牌副标题 */
  subtitle?: string;
  /** logo 图片 URL（可用插件静态资源） */
  logo?: string;
  /** 输入框上方的提示语 */
  hint?: string;
  /** 登录卡片下方的说明文字 */
  tip?: string;
  /** 页面底部版权文字 */
  footer?: string;
}

/** WebUI 可注入的位置 */
export type UiSlotName =
  /** 登录页卡片下方 */
  | 'login.after'
  /** 登录页卡片上方 */
  | 'login.before'
  /** 主界面顶栏右侧 */
  | 'layout.header'
  /** 主界面侧栏底部（退出登录上方） */
  | 'layout.sidebar'
  /** 设置页底部 */
  | 'settings.after';

export interface UiSlot {
  /** 插槽名 */
  name: UiSlotName;
  /** 内容（复用区块类型：text / html / form / actions / stats） */
  content: UiBlock;
  /** 排序，小的靠前 */
  order?: number;
  /** 访问权限，默认 admin */
  access?: UiAccess;
  /** 更细的可见性条件 */
  when?: UiWhen;
}

export interface RegisteredSlot extends UiSlot {
  plugin: string;
}
