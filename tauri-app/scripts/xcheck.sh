#!/usr/bin/env bash
# 后端平台代码的三目标编译校验(在 Linux 开发机上跑)。
#
# Tauri 本体在 macOS / Windows 目标上需要对应的 C / ObjC 工具链,没法从 Linux
# 交叉 check。但平台相关的代码集中在 src/platform.rs 与 src/resources.rs,
# 它们只依赖 libc / sysinfo / serde(Windows 上再加 windows-sys,只有声明、
# 没有 C 代码)——可以单独放进一个临时 crate,对三个平台的四个目标各
# `cargo check` 一遍(连同测试代码)。依赖版本与 features 必须和
# src-tauri/Cargo.toml 保持一致;版本沿用 src-tauri/Cargo.lock,和真实构建相同。
#
# 用法: scripts/xcheck.sh            # 全部目标
#       scripts/xcheck.sh target...  # 只查指定目标
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cat > "$work/Cargo.toml" <<'EOF'
[package]
name = "opennex-xcheck"
version = "0.0.0"
edition = "2021"

[lib]
path = "lib.rs"

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
libc = "0.2"
sysinfo = "0.33"

[target.'cfg(windows)'.dependencies]
windows-sys = { version = "0.61", features = [
  "Win32_Foundation",
  "Win32_UI_Shell",
  "Win32_UI_WindowsAndMessaging",
  "Win32_System_Diagnostics_ToolHelp",
  "Win32_System_Console",
  "Win32_System_Pipes",
  "Win32_System_Threading",
] }

[workspace]
EOF
cp "$root/src-tauri/Cargo.lock" "$work/Cargo.lock"
cat > "$work/lib.rs" <<EOF
#[path = "$root/src-tauri/src/platform.rs"]
pub mod platform;
#[path = "$root/src-tauri/src/resources.rs"]
pub mod resources;
EOF

targets=("$@")
if [ ${#targets[@]} -eq 0 ]; then
  # Linux 本机 / macOS(Apple Silicon 与 Intel 同源码)/ Windows x64 / Windows ARM64
  targets=(x86_64-unknown-linux-gnu x86_64-apple-darwin x86_64-pc-windows-gnu aarch64-pc-windows-msvc)
fi

status=0
for target in "${targets[@]}"; do
  echo "=== $target"
  # 警告也算失败:平台分支里「从不读取的字段」往往是忘了接线的信号。
  if (cd "$work" && RUSTFLAGS="-Dwarnings" cargo check --quiet --tests --target "$target" 2>&1 | sed 's/^/    /'); then
    echo "    OK"
  else
    echo "    FAILED"
    status=1
  fi
done
exit $status
