#!/usr/bin/env bash
# 自动检测并重启服务（server:15001, web:15000）

set -e

WEB_PORT=15000
SERVER_PORT=15001

echo "=== 检测并清理旧进程 ==="

for port in $WEB_PORT $SERVER_PORT; do
  pid=$(lsof -ti:$port 2>/dev/null | head -1)
  if [ -n "$pid" ]; then
    echo "  端口 $port 被占用 (PID: $pid)，正在终止..."
    kill "$pid" 2>/dev/null || true
    sleep 0.5
    # 强杀残留
    lsof -ti:$port 2>/dev/null | xargs kill -9 2>/dev/null || true
    echo "  端口 $port 已释放"
  else
    echo "  端口 $port 未被占用"
  fi
done

echo ""
echo "=== 启动服务 ==="
pnpm dev
