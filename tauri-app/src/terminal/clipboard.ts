// 统一剪贴板封装:原生插件(tauri-plugin-clipboard-manager) → Web Async
// Clipboard → execCommand 传统路径,三级兜底。
//
// 为什么不直接用 navigator.clipboard:WebKitGTK(Linux)下 Async Clipboard
// 经常直接拒绝(readText 抛 NotAllowedError,或非安全上下文里整个 API 不
// 存在),且 paste 路径没有 execCommand 等价物——表现为「经常无法复制/粘
// 贴」。原生插件走 Rust 侧 arboard,三平台行为一致;Web API 仅作插件不可
// 用时的兜底(如浏览器 dev 模式)。
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";

/** Tauri 环境判定:浏览器 dev 模式没有 __TAURI_INTERNALS__,插件调用会抛错。 */
function inTauri(): boolean {
  return typeof window !== "undefined" && !!(window as any).__TAURI_INTERNALS__;
}

let pluginBroken = false;

/** 写入剪贴板。返回是否成功。 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (inTauri() && !pluginBroken) {
    try {
      await writeText(text);
      return true;
    } catch {
      // 插件权限缺失/未注册等:标记坏掉,后续直接走 Web 路径,不再反复试
      pluginBroken = true;
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 读取剪贴板文本;失败返回 null(调用方静默降级)。 */
export async function pasteFromClipboard(): Promise<string | null> {
  if (inTauri() && !pluginBroken) {
    try {
      const text = await readText();
      return typeof text === "string" ? text : null;
    } catch {
      pluginBroken = true;
    }
  }
  try {
    if (navigator.clipboard?.readText) {
      const text = await navigator.clipboard.readText();
      if (text) return text;
    }
  } catch {
    /* WebKitGTK 常态性拒绝,降级返回 */
  }
  return null;
}
