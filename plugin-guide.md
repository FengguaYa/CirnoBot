# 插件开发指南

> 这份文档的目标读者是「生成插件的 AI」。请严格按这里的 API 写，不要臆造方法。

---

## 1. 插件是什么

一个插件就是一个目录，放在 `plugins/` 下：

```
plugins/
└── my-plugin/
    ├── index.ts        # 入口（必需）
    ├── package.json    # 元信息（推荐）
    └── web/            # 可选，插件自己的 WebUI
```

**元信息写在 `package.json` 里**，改基本信息不用翻入口代码：

```json
{
  "name": "my-plugin",
  "displayName": "我的插件",
  "version": "1.0.0",
  "description": "插件说明",
  "author": "你的名字",
  "tags": ["管理", "实用"]
}
```

| 字段 | 说明 |
|---|---|
| `name` | 实际标识（建议与目录名一致） |
| `displayName` | **WebUI 里显示的名字**；不填则用 `name` |
| `version` / `description` / `author` | 版本、描述、作者 |
| `tags` | 标签数组，可在插件页搜索、可隐藏显示 |

> 元信息也可以写在 `index.ts` 的默认导出里（`name` / `version` / `description` / `author` / `tags`），
> 但 **`package.json` 优先**。建议统一放 package.json，入口只保留 `config` / `configUi` / `setup`。

插件可以通过插件页的「导入插件」上传 zip 安装，也可以直接放进 `plugins/` 后重启。

### 入口文件

```ts
export default {
  config: {},      // 可选，配置默认值
  configUi: {},    // 可选，配置项展示方式
  setup(ctx) {     // 必需
    // 在这里注册一切
  },
};
```

`configUi` 用来告诉 WebUI 怎么渲染配置项（不写则按值的类型自动推断）：

```ts
export default {
  config: { mode: 'ws', token: '', retry: 3 },
  configUi: {
    mode: {
      type: 'select',
      label: '连接模式',
      options: [
        { label: '正向', value: 'ws' },
        { label: '反向', value: 'ws-reverse' },
      ],
    },
    token: { type: 'password', label: '访问令牌' },
    retry: { type: 'number', label: '重试次数' },
  },
  setup(ctx) {},
};
```

可用 `type`：`text` / `number` / `password` / `textarea` / `select` / `switch`。

支持 `.ts` 和 `.js`。框架会用 esbuild 编译，**不需要你处理构建**。

---

## 2. 最小可用插件

```ts
export default {
  name: 'hello',
  description: '收到消息就复读',
  setup(ctx) {
    ctx.onMessage(async (event) => {
      if (event.plainText === '你好') {
        await event.reply('你好呀！')
      }
    })
  },
};
```

---

## 3. ctx API 速查表

| 成员 | 说明 |
|---|---|
| `ctx.name` / `ctx.version` / `ctx.description` | 插件元信息 |
| `ctx.config` | 配置对象（默认值 + 磁盘配置合并后的结果） |
| `ctx.logger` | 日志器：`debug/info/warn/error` |
| `ctx.onMessage(fn)` | 监听消息 |
| `ctx.onNotice(fn)` | 监听通知（入群/退群/戳一戳等） |
| `ctx.onRequest(fn)` | 监听请求（加好友/加群） |
| `ctx.middleware(fn, opts?)` | 注册中间件（可拦截消息） |
| `ctx.command(name, desc)` | 注册命令，链式 `.usage()` / `.alias()` / `.action()` |
| `ctx.provide(name, impl)` | 向其它插件提供服务 |
| `ctx.use<T>(name)` | 使用其它插件的服务 |
| `ctx.reply(event, content)` | 回复 |
| `ctx.sendGroup(groupId, content)` | 发到群 |
| `ctx.sendPrivate(userId, content)` | 发到私聊 |
| `ctx.call(action, params)` | 调用平台原生 API（进阶） |
| `ctx.ui.page(page)` | 注册声明式 WebUI 页面 |
| `ctx.ui.slot(name, content)` | 向既有 UI 位置注入内容（登录页/顶栏/侧栏） |
| `ctx.ui.extension(ext)` | 注册扩展页面（插件自带整页 HTML 或静态目录） |
| `ctx.ui.login(override)` | 覆盖登录页内容（标题/logo/提示/页脚） |
| `ctx.ui.hide(elements)` | 让指定 WebUI 元素消失 |
| `ctx.api.get/post/put/delete(path, handler, { access })` | 注册插件 HTTP 接口 |
| `ctx.adapter.register(adapter)` | 注册平台适配器（适配器插件用） |
| `ctx.auth.createUserSession(qq)` | 创建普通用户会话（自定义登录用） |
| `ctx.system.config` | 只读的全局配置 |
| `ctx.effect(fn)` | 注册资源（返回清理函数） |
| `ctx.setInterval(fn, ms)` | 定时器（卸载自动清理） |
| `ctx.setTimeout(fn, ms)` | 一次性定时器 |
| `ctx.onDispose(fn)` | 注册卸载钩子 |
| `ctx.saveConfig(patch)` | 增量保存配置 |
| `ctx.dataPath` / `ctx.configPath` | 插件数据目录 / 配置文件路径 |

---

## 4. 消息事件对象

```ts
interface MessageEvent {
  kind: 'message'
  platform: 'onebot11' | 'telegram' | 'discord' | string
  chatType: 'group' | 'private' | 'channel'
  time: number
  selfId: string          // 机器人账号
  userId: string          // 发送者
  groupId?: string        // 群号（私聊没有）
  messageId?: string
  segments: Segment[]     // 消息段数组
  plainText: string       // 纯文本（推荐用它做关键词匹配）
  sender: { name?: string; role?: 'owner'|'admin'|'member' }
  raw: unknown            // 平台原始事件

  reply(content: ContentInput): Promise<string | undefined>
  send(content: ContentInput): Promise<string | undefined>
}
```

消息段类型：

```ts
{ type: 'text'; text: string }
{ type: 'image'; url?: string; file?: string }
{ type: 'at'; userId: string; name?: string }
{ type: 'face'; id: string | number }
{ type: 'reply'; messageId: string }
{ type: 'record'; url?: string }
{ type: 'video'; url?: string }
{ type: 'file'; url?: string; name?: string }
{ type: 'json'; data: unknown }
```

发送内容可以是字符串、单个段、或段数组：

```ts
await event.reply('纯文本')
await event.reply([{ type: 'at', userId: event.userId }, { type: 'text', text: ' 你好' }])
```

---

## 5. 五个扩展点

### 5.1 截获消息（中间件）

**这是最重要的能力。** 调用 `next()` 放行；不调用就是拦截，后面的所有插件都收不到。

```ts
ctx.middleware(async (event, next) => {
  if (event.kind !== 'message') return next()

  if (shouldBlock(event)) {
    return               // 拦截：不调 next()
  }
  return next()          // 放行
}, { priority: 0 })      // 数字越小越先执行，默认 100
```

只对特定事件生效：

```ts
ctx.middleware(async (event, next) => {
  // ...
  return next()
}, {
  priority: 10,
  filter: (event) => event.kind === 'message' && event.groupId === '123456',
})
```

### 5.2 命令

```ts
ctx
  .command('ban', '拉黑用户')          // 命令名, 描述
  .usage('ban <QQ号> [原因]')          // 用法说明（可选）
  .alias('blacklist-add')              // 别名（可选）
  .action(async (event, args, raw) => {
    const qq = args[0]
    if (!qq) {
      await event.reply('用法：/ban <QQ号> [原因]')
      return
    }
    await event.reply(`已拉黑 ${qq}`)
  })
```

- 默认命令前缀：`/`、`.`、`#`
- `args` 是按空格切分后的参数数组
- 一条消息命中命令后，**不会再分发给 `onMessage`**（避免重复处理）

### 5.3 插件间调用（服务）

```ts
// 提供方
ctx.provide('weather', {
  async get(city: string) {
    return { temp: 20, city }
  },
})

// 使用方
const weather = ctx.use<{ get(city: string): Promise<{ temp: number; city: string }> }>('weather')
if (weather) {
  const data = await weather.get('上海')
}
```

`ctx.use` 在对方插件未启用时返回 `undefined`，**必须判空**。

### 5.4 WebUI 页面

```ts
ctx.ui.page({
  id: 'dashboard',           // 插件内唯一
  title: '仪表盘',
  icon: '📊',
  description: '说明文字',
  blocks: [
    { type: 'stats', items: [{ label: '在线', value: 3 }] },
    {
      type: 'table',
      source: '/api/plugin/my-plugin/list',   // 必须是自己注册的接口
      columns: [{ key: 'qq', label: 'QQ' }, { key: 'reason', label: '原因' }],
      emptyText: '暂无数据',
    },
    {
      type: 'form',
      title: '添加',
      action: '/api/plugin/my-plugin/add',
      submitText: '提交',
      fields: [
        { key: 'qq', label: 'QQ 号', type: 'text', required: true },
        { key: 'reason', label: '原因', type: 'text' },
      ],
    },
  ],
})
```

可用区块类型：

| type | 用途 |
|---|---|
| `table` | 数据表格，从 `source` 拉数组 |
| `form` | 表单，提交到 `action` |
| `stats` | 指标卡片 |
| `text` | 文本段落 |
| `html` | 原始 HTML（逃生口） |
| `actions` | 按钮组 |

表单字段类型：`text` / `number` / `password` / `textarea` / `select` / `switch` / `tags`

### 5.5 插件接口

页面要的数据由插件自己提供：

```ts
ctx.api.get('/list', () => {
  return [{ qq: '123', reason: '刷屏' }]
})

ctx.api.post('/add', async (req) => {
  const body = req.body as { qq: string; reason?: string }
  if (!body?.qq) throw new Error('缺少 qq')
  // ...
  return { ok: true }
})

ctx.api.post('/remove/:qq', async (req) => {
  const qq = req.params.qq
  // ...
  return { ok: true }
})
```

- 路径前缀自动加 `/api/plugin/<插件名>`
- 鉴权由框架处理，**插件不需要校验 token**
- 抛出的错误会以 500 + `{ error: "..." }` 返回

#### 接口权限

第三个参数声明访问级别：

```ts
ctx.api.get('/list', handler)                          // 默认 admin
ctx.api.get('/my', handler, { access: 'user' })        // 管理员 + 普通用户
ctx.api.post('/login', handler, { access: 'public' })  // 无需登录
```

| access | 谁能访问 |
|---|---|
| `admin`（默认） | 仅管理员 |
| `user` | 管理员 + 已登录的普通用户 |
| `public` | 任何人（用于自定义登录、验证码等） |

### 5.6 UI 注入（slot）

插件不是只能在左侧加栏目——可以把内容插进 WebUI 的既有位置：

```ts
ctx.ui.slot('login.after', {
  type: 'html',
  content: '<div>用 QQ 号登录的入口由插件提供</div>',
}, { order: 10 })

ctx.ui.slot('layout.header', {
  type: 'actions',
  buttons: [{ label: '刷新缓存', action: '/api/plugin/my-plugin/flush' }],
})

ctx.ui.slot('layout.sidebar', { type: 'text', content: '版本 1.0' })
```

可用插槽：

| 插槽名 | 位置 |
|---|---|
| `login.before` | 登录卡片上方 |
| `login.after` | 登录卡片下方 |
| `layout.header` | 主界面顶栏右侧 |
| `layout.sidebar` | 侧栏底部（退出登录上方） |
| `settings.after` | 设置页底部 |

`content` 复用区块类型（`text` / `html` / `form` / `actions` / `stats`）。
登录页插槽无需登录即可加载。

### 5.7 扩展页面（extension）

声明式页面由框架渲染、风格统一；**扩展页面**是插件自己的 WebUI，用 iframe 承载，
框架完全不管它的样式与交互。适合画布、编辑器、监控面板，甚至一整个 Vue/React 应用。

三种形态：

```ts
// ① 内联 HTML（简单场景）
ctx.ui.extension({
  id: 'inline',
  title: '内联页',
  html: '<html><body><h1>Hello</h1></body></html>',
})

// ② 单个 HTML 文件（相对插件目录）
ctx.ui.extension({ id: 'file', title: '文件页', file: 'page.html' })

// ③ 静态目录（推荐：多文件、JS/CSS、完整 SPA）
//    目录内容挂载到 /api/ext/<插件名>/<id>/
ctx.ui.extension({ id: 'web', title: '自建 WebUI', dir: 'web' })
```

用 `dir` 时：

- 入口是 `<dir>/index.html`
- 页面内的 `style.css`、`app.js` 等**相对路径**可直接写，框架会正确解析
- 找不到文件时自动回退到 `index.html`（支持前端路由的 SPA）
- 静态资源通过 Cookie 鉴权，页面里的 `fetch('/api/plugin/xxx/yyy')` 会自动带上登录态

### 5.8 修改登录页（login）

`slot` 是「往里加」，`login` 是「改现有的」——可以直接改掉品牌名、副标题、logo、提示语、页脚。
多个插件都声明时，后注册的字段覆盖先注册的。

```ts
ctx.ui.login({
  title: '我的机器人',
  subtitle: '内部使用',
  logo: '/api/ext/my-plugin/brand/logo.png',   // 可用插件自己的图片
  hint: '请使用工号登录',
  tip: '忘记口令请联系管理员',
  footer: '© 2026 MyCompany',
})
```

支持字段：`title` / `subtitle` / `logo` / `hint` / `tip` / `footer`。

### 5.9 让 WebUI 元素消失（hide）

如果某个元素与你的插件冲突，可以直接让它隐藏（用语义化 ID，不要用 CSS 选择器）：

```ts
ctx.ui.hide('login.footer')                                   // 单个
ctx.ui.hide(['layout.header.github', 'layout.header.theme'])   // 多个
```

可隐藏的元素：

| ID | 位置 |
|---|---|
| `layout.brand` | 侧栏顶部品牌区 |
| `layout.header.connection` | 顶栏连接状态 |
| `layout.header.stats` | 顶栏事件/命令统计 |
| `layout.header.github` | 顶栏 GitHub 按钮 |
| `layout.header.theme` | 顶栏主题切换按钮 |
| `login.brand` | 登录页品牌区 |
| `login.hint` | 登录页「请输入访问口令」提示 |
| `login.footer` | 登录页页脚版权 |
| `plugins.toolbar.search` | 插件页搜索框 |
| `plugins.toolbar.import` | 插件页「导入插件」按钮 |
| `plugins.toolbar.refresh` | 插件页「刷新」按钮 |

多个插件可以各自隐藏，效果取并集；插件卸载后自动恢复显示。

### 5.10 自定义登录（QQ 号登录这类需求）

用 `ctx.ui.loginMethod()` 注册登录方式：登录页会自动出现入口，**前端负责保存返回的 token 并进入主界面**（不用自己拼 slot）。

```ts
ctx.ui.loginMethod({
  id: 'qq',
  label: '用 QQ 号登录',
  icon: '🐧',
  description: '需要先添加机器人为好友',
  fields: [
    { key: 'qq', label: 'QQ 号', type: 'text', required: true },
    { key: 'code', label: '验证码', type: 'text', required: true },
  ],
  async handle(input) {
    const qq = String(input.qq ?? '').trim()
    const code = String(input.code ?? '').trim()
    if (!verifyMyCode(qq, code)) throw new Error('验证码错误')

    // 创建普通用户会话；返回 token 即登录成功
    return { token: ctx.auth.createUserSession(qq).token }
  },
})
```

要点：

- `handle` 抛错 → 登录页直接显示这个错误信息
- `return { token }` → 前端保存 token，以 `role: 'user'` 身份进入
- 一个插件可以注册多个登录方式（不同 `id`）
- 不需要写 slot，也不需要自己处理 token 存储

#### 让内容只对 QQ 登录用户可见

页面 / slot / 扩展页都支持 `when` 条件：

```ts
// 只有普通用户（QQ 登录）能看到
ctx.ui.page({
  id: 'profile',
  title: '我的资料',
  when: { role: 'user' },
  blocks: [],
})

// 只有指定的 QQ 号能看到
ctx.ui.page({
  id: 'vip-panel',
  title: '专属面板',
  when: { userIds: ['123456'] },
  blocks: [],
})

// 注入侧栏，但只对 QQ 登录用户显示
ctx.ui.slot(
  'layout.sidebar',
  { type: 'text', content: '欢迎回来' },
  { when: { role: 'user' } },
)
```

规则：

| 条件 | 效果 |
|---|---|
| `when.role: 'admin'` | 仅管理员 |
| `when.role: 'user'` | 普通用户 + 管理员都可见 |
| `when.userIds: [...]` | 仅这些 QQ 号（管理员不受限制，方便管理） |
| `when.excludeUserIds: [...]` | 这些 QQ 号不可见 |

`access` 仍然可用，它是 `when` 的简写（`access: 'user'` 等价于 `when: { role: 'user' }`）。

#### 在接口里判断「是谁在请求」

`ctx.api` 的 handler 能拿到当前身份：

```ts
ctx.api.get(
  '/me',
  async (req) => ({
    isQQLogin: req.session?.role === 'user',
    qq: req.session?.userId ?? null,
  }),
  { access: 'user' },
)
```

- `access: 'public'` 的接口，`req.session` 为 `null`
- 口令登录：`{ role: 'admin' }`
- QQ 登录：`{ role: 'user', userId: '12345' }`

---

## 6. 资源与生命周期

所有注册的东西都会在插件卸载/重载时自动清理。**不要用裸 `setInterval` 或全局变量存状态**，否则会泄漏。

```ts
// ✅ 正确：自动清理
ctx.setInterval(() => doSomething(), 60_000)

// ✅ 正确：自定义资源
ctx.effect(() => {
  const timer = setInterval(tick, 1000)
  return () => clearInterval(timer)   // 返回清理函数
})

// ✅ 正确：卸载钩子
ctx.onDispose(() => {
  // 关闭连接、保存数据等
})

// ❌ 错误：不会被回收
setInterval(() => doSomething(), 60_000)
```

---

## 7. 配置与持久化

```ts
export default {
  config: {
    enabled: true,
    groups: [] as string[],
    threshold: 3,
  },
  setup(ctx) {
    // 读取（已合并默认值）
    const enabled = ctx.config.enabled as boolean
    const groups = ctx.config.groups as string[]

    // 保存（增量合并）
    await ctx.saveConfig({ threshold: 5 })
  },
}
```

配置默认值会出现在插件的「配置」弹窗里，用户可直接改。

需要存大量数据时，用 `ctx.dataPath` 下的文件：

```ts
import fs from 'node:fs'
import path from 'node:path'

const file = path.join(ctx.dataPath, 'data.json')
fs.writeFileSync(file, JSON.stringify(data))
```

---

## 8. 完整示例：黑名单插件

见 `plugins/blacklist/index.ts`。它演示了全部五个扩展点，可以作为模板复制修改。

---

## 9. 注意事项

1. **不要 `import` 框架源码**。插件是独立单元，只能通过 `ctx` 使用能力。
2. **不要依赖 `require` 加载其它插件的文件**。插件间通信必须走 `provide` / `use`。
3. **不要用全局变量存状态**。卸载后全局变量不会清理，会造成泄漏。
4. **中间件里必须要么 `next()` 要么 `return`**，不要既不调 `next()` 又继续 await 别的异步操作。
5. **`ctx.use` 可能返回 `undefined`**，必须判空。
6. **命令名不要带前缀**，前缀在框架层统一处理。
7. **插件 UI 的 `source` / `action` 必须是自己注册的接口路径**，不要写外部 URL（会被鉴权拦截）。
8. 插件在**宿主进程内**运行，可以读写文件、访问网络，等同于完全信任 —— 只安装可信来源的插件。
