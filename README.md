# CirnoBot

> ⚠️ **声明**
>
> 本项目由 **AI 辅助编写**，**仅供本人自用**，不保证稳定性、安全性或可用性。
> 请勿直接用于生产环境；因使用本软件造成的任何后果由使用者自行承担。
> 插件以完全信任方式运行，只应安装来源可信的插件。

可扩展的多平台聊天机器人插件框架 —— Node.js + TypeScript。

## 快速开始

**一键启动**（推荐，会自动安装依赖并构建前端）：

```bash
# Windows：双击 start.bat
# Linux / macOS：
chmod +x start.sh && ./start.sh
```

**手动启动**：

```bash
npm install

# 后端
npm start          # 或 npm run dev（文件变动自动重启）

# 前端（首次或前端有改动时）
cd webui
npm install
npm run build
```

启动后访问 **http://127.0.0.1:3081**，口令会打印在启动日志里（首次启动自动生成）。

## 插件开发

完整 API 参考见 **[plugin-guide.md](plugin-guide.md)**。

最小示例：

```ts
export default {
  name: 'hello',
  setup(ctx) {
    ctx.command('hello', '打个招呼')
      .action(async (event) => {
        await event.reply('你好呀！')
      })
  },
}
```