#!/usr/bin/env bash
#
# CirnoBot 一键启动脚本（Linux / macOS）
# 用法：./start.sh
#
set -u

cd "$(dirname "$0")" || exit 1

echo "============================================"
echo "   CirnoBot 启动器"
echo "============================================"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未找到 Node.js。"
  echo "       请先安装 Node.js 22 或更高版本：https://nodejs.org/"
  exit 1
fi

echo "Node.js 版本: $(node -v)"
echo

if [ ! -d node_modules ]; then
  echo "[1/3] 安装后端依赖..."
  npm install --no-audit --no-fund || {
    echo "[错误] 后端依赖安装失败，请检查网络或代理设置。"
    exit 1
  }
else
  echo "[1/3] 后端依赖已存在，跳过"
fi
echo

if [ ! -f webui/dist/index.html ]; then
  echo "[2/3] 构建前端（首次启动需要几分钟）..."
  (
    cd webui || exit 1
    if [ ! -d node_modules ]; then
      npm install --no-audit --no-fund || exit 1
    fi
    npm run build || exit 1
  ) || {
    echo "[错误] 前端构建失败。"
    exit 1
  }
else
  echo "[2/3] 前端已构建，跳过"
fi
echo

echo "[3/3] 启动 CirnoBot..."
echo
echo "  访问地址会在下面的日志中打印（默认 http://127.0.0.1:3081）"
echo "  首次启动的访问口令也会打印出来，请妥善保存"
echo "  按 Ctrl+C 停止服务"
echo

exec npm start
