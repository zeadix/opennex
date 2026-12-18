import { getCurrentWindow } from "@tauri-apps/api/window";
import { unsafeCommand } from "./registry";

export const terminalPathTargets = new WeakMap<Element, (source: string[] | "files" | "folders") => void>();

// Wry 0.57 passes GTK widget coordinates and Cocoa points through unchanged.
// WebView2 uses physical client pixels, including the monitor's scaling.
export function listenForFileDrops() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  let current: Element | null = null;
  let disposed = false;
  function highlight(next: Element | null) {
    if (current === next) return;
    current?.classList.remove("term-file-target");
    next?.classList.add("term-file-target");
    current = next;
  }
  const listener = getCurrentWindow().onDragDropEvent(({ payload }) => {
    if (disposed) return;
    if (payload.type === "leave" || (payload.type !== "over" && !payload.paths.length)) {
      highlight(null);
      return;
    }
    const scale = /^Win/i.test(navigator.platform) ? window.devicePixelRatio : 1;
    const { x, y } = payload.position;
    const hit = document.elementFromPoint(x / scale, y / scale);
    const pane = hit?.closest(".term-host");
    const target = pane && terminalPathTargets.has(pane) &&
      (hit === pane || hit?.closest(".xterm")) ? pane : null;
    if (payload.type === "drop") {
      highlight(null);
      if (target) terminalPathTargets.get(target)?.(payload.paths);
    } else {
      highlight(target);
    }
  });
  listener.catch(e => console.error("Terminal file drop listener", e));
  return () => {
    disposed = true;
    highlight(null);
    void listener.then(stop => stop(), () => {});
  };
}

function quotePath(path: string, shell: string): string | null {
  if (unsafeCommand(path) || !/^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\)/i.test(path)) return null;
  const drive = /^([a-z]):[\\/]/i.exec(path);
  if (shell === "wsl") {
    if (!drive) return null;
    path = "/mnt/" + drive[1].toLowerCase() + "/" + path.slice(3).replaceAll("\\", "/");
  }
  if (shell === "cmd") {
    // cmd expands environment variables even between double quotes.
    if (/["%!]/.test(path)) return null;
    return /^[\p{L}\p{N}_./:\\-]+$/u.test(path) ? path : '"' + path + '"';
  }
  if (shell === "powershell" || shell === "pwsh") {
    if (/[\u2018-\u201b]/.test(path)) return null;
    return /^[\p{L}\p{N}_./:\\-]+$/u.test(path) ? path : "'" + path.replaceAll("'", "''") + "'";
  }
  if (drive && shell !== "wsl") path = path.replaceAll("\\", "/");
  if (/^[\p{L}\p{N}_./:-]+$/u.test(path)) return path;
  if (shell === "fish") return "'" + path.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

export function pathArguments(paths: string[], shell: string, line: string) {
  const args = paths.map(path => quotePath(path, shell.toLowerCase().replace(/\.exe$/, "")));
  if (!args.length || args.includes(null)) return null;
  // Keep "--file=" and paths already preceded by a space intact.
  return (line && !/[\s=]$/.test(line) ? " " : "") + args.join(" ");
}
