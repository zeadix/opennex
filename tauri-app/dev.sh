#!/usr/bin/env bash
# One-shot dev launcher: starts the vite dev server in the background,
# runs the Tauri app (debug builds auto-connect to it for hot reload),
# and cleans the server up on exit.
set -e
cd "$(dirname "$0")"

# Tauri 开发版固定连接 tauri.conf.json 的 devUrl(:5183)——端口不可配置:
# 换了端口,应用会连到别的服务上。
PORT=5183
APP_DIR="$(pwd)"

cleanup() {
  [ -n "$VITE_PID" ] && kill "$VITE_PID" 2>/dev/null
}
trap cleanup EXIT

# 回收本项目遗留的 vite(上次 dev.sh 没杀干净 / 已僵死——Tauri 窗口会连上
# 一个提供旧代码的服务,前端改动全部"看起来没生效")。
# 只回收属于本项目的进程:端口若被别的项目占用,不能杀——那会误伤别人的
# dev server,而本应用也会连到那个项目的页面上。此时直接报错并指出占用者。
for pid in $(ss -tlnpH "sport = :$PORT" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u); do
  if tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -qF "$APP_DIR" \
     || [[ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" == "$APP_DIR"* ]]; then
    kill "$pid" 2>/dev/null || true
  else
    echo "ERROR: 端口 :$PORT 已被其他项目占用 —— $(readlink -f "/proc/$pid/cwd" 2>/dev/null || echo '未知目录')" >&2
    echo "       OpenNex 开发版固定使用 :$PORT(tauri.conf.json 的 devUrl)。请先停掉那个 dev server。" >&2
    exit 1
  fi
done
sleep 0.3

npm run dev -- --port "$PORT" --strictPort > /tmp/opennex-vite.log 2>&1 &
VITE_PID=$!
for _ in $(seq 1 30); do
  curl -s -o /dev/null "http://localhost:$PORT" && break
  sleep 0.3
done
if ! curl -s -o /dev/null "http://localhost:$PORT"; then
  echo "ERROR: vite dev server failed to start; see /tmp/opennex-vite.log" >&2
  exit 1
fi
echo "vite dev server ready on :$PORT (fresh)"

cd src-tauri
cargo run
