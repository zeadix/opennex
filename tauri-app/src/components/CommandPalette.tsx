import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n-context";
import { FiTerminal } from "react-icons/fi";

/** 一条可执行命令。菜单、命令面板、快捷键共用同一份动作来源。 */
export interface CommandItem {
  id: string;
  title: string;
  /** 次要说明(分组名 / 英文名),参与搜索。 */
  hint?: string;
  /** 英文别名(程序员混输 theme/ssh/copy 也能命中;界面语言非英文时提供)。 */
  alias?: string;
  /** 展示用的快捷键(来自实际绑定)。 */
  shortcut?: string;
  run: () => void;
}

/** 模糊匹配打分:null = 不匹配。子串 > 前缀 > 子序列 > 提示字段。 */
export function scoreCommand(item: CommandItem, q: string): number | null {
  const query = q.toLowerCase().trim();
  if (!query) return 1000;
  const t = item.title.toLowerCase();
  if (t.includes(query)) return 3000 - t.indexOf(query);
  if ((item.shortcut ?? "").toLowerCase().includes(query)) return 2000;
  if ((item.hint ?? "").toLowerCase().includes(query)) return 1000;
  const alias = (item.alias ?? "").toLowerCase();
  if (alias && alias.includes(query)) return 800;
  // 子序列(gi → G it st atus 之类缩写输入)
  let i = 0;
  for (const ch of t) {
    if (ch === query[i]) i++;
    if (i === query.length) return 500;
  }
  return null;
}

/** 过滤 + 排序:命中分数降序;同分保持传入顺序(父组件已按最近使用排好)。 */
export function filterCommands(items: CommandItem[], q: string): CommandItem[] {
  if (!q.trim()) return items;
  return items
    .map((it, idx) => ({ it, idx, score: scoreCommand(it, q) }))
    .filter((x) => x.score !== null)
    .sort((a, b) => (b.score! - a.score!) || (a.idx - b.idx))
    .map((x) => x.it);
}

const RECENT_KEY = "opennex-command-recent";
const RECENT_MAX = 12;

export function loadRecentCommands(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function recordRecentCommand(id: string) {
  try {
    const prev = loadRecentCommands().filter((x) => x !== id);
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...prev].slice(0, RECENT_MAX)));
  } catch {
    /* ignore */
  }
}

/** 命令面板(Ctrl+Shift+P):顶部居中浮层,模糊搜索全部动作。 */
export default function CommandPalette({
  items,
  onClose,
  onRun,
}: {
  items: CommandItem[];
  onClose: () => void;
  /** 运行入口(父组件在此记录最近使用)。 */
  onRun: (item: CommandItem) => void;
}) {
  const T = useI18n();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const list = useMemo(() => filterCommands(items, q), [items, q]);
  useEffect(() => setSel(0), [q]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    listRef.current?.querySelector('[data-sel="1"]')?.scrollIntoView({ block: "nearest" });
  }, [sel, list]);

  const runIdx = (i: number) => {
    const item = list[i];
    if (!item) return;
    onClose();
    onRun(item);
  };

  return (
    <div
      className="fixed inset-0 z-[8600]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="animate-fade-up absolute left-1/2 top-[12%] w-[560px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] shadow-[var(--shadow-lift)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <FiTerminal size={14} className="shrink-0 text-[var(--text-faint)]" aria-hidden="true" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.max(0, Math.min(s + 1, list.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runIdx(sel);
              } else if (e.key === "Escape") {
                e.stopPropagation();
                onClose();
              }
            }}
            placeholder={T.cpPlaceholder}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
            style={{ userSelect: "text" }}
          />
        </div>
        <div ref={listRef} className="pop-list max-h-[320px] overflow-y-auto">
          {list.length === 0 && (
            <div className="px-4 py-6 text-center text-[12px] text-[var(--text-dim)]">{T.cpEmpty}</div>
          )}
          {list.map((it, i) => (
            <div
              key={it.id}
              data-sel={i === sel ? "1" : undefined}
              className={`pop-item ${i === sel ? "sel" : ""}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => runIdx(i)}
            >
              <span className="min-w-0 flex-1 truncate">{it.title}</span>
              {it.hint && (
                <span className="shrink-0 text-[10.5px] text-[var(--text-faint)]">{it.hint}</span>
              )}
              {it.shortcut && (
                <kbd className="shrink-0 font-mono text-[10.5px] text-[var(--text-faint)]">{it.shortcut}</kbd>
              )}
            </div>
          ))}
        </div>
        <div className="pop-foot">
          <span>{T.cpHint}</span>
        </div>
      </div>
    </div>
  );
}
