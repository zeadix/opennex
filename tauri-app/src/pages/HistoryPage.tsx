import { useI18n } from '../i18n-context';
import { useEffect, useState, useSyncExternalStore } from "react";
import { FiClock, FiCopy, FiTrash2, FiSearch } from "react-icons/fi";
import { loadShortcuts } from "../shortcuts/shortcuts";
import EmptyState from "../components/EmptyState";
import { invoke } from "../terminal/tauri";
import { getFocusedSlot, subscribeFocusedSlot } from "../terminal/registry";
import { copyToClipboard } from "../terminal/clipboard";

interface HistEntry {
  id: number;
  cmd: string;
  hits: number;
}

/** 历史指令按【终端】隔离:本页展示当前聚焦终端自己的历史。
 *  会话由布局恢复重建(槽位号稳定),历史随终端走;关闭终端即清。
 *  面板是常驻的 dock 标签页:跟随聚焦终端切换,显示期间定时刷新(刚执行
 *  的指令不用重开面板就会出现);`active` 为假(藏在标签组背后)时不请求。 */
export default function HistoryPage({ active }: { active: boolean }) {
  const sessionId = useSyncExternalStore(subscribeFocusedSlot, getFocusedSlot);
  return <TerminalHistoryPage key={sessionId} sessionId={sessionId} active={active} />;
}

const REFRESH_MS = 3000;

function TerminalHistoryPage({ sessionId, active }: { sessionId: number; active: boolean }) {
  const T = useI18n();
  const [items, setItems] = useState<HistEntry[]>([]);
  const [copied, setCopied] = useState<number | null>(null);

  useEffect(() => {
    if (!sessionId || !active) return;
    let stale = false;
    let timer = 0;
    let revision = 0;
    const load = () => {
      window.clearTimeout(timer);
      const request = ++revision;
      invoke<HistEntry[]>("get_history", { sessionId: String(sessionId) })
        .then((list) => {
          if (stale || request !== revision) return;
          // 内容没变就沿用旧数组,不触发无谓的重绘。
          setItems((prev) => (prev.length === list.length && prev.every((x, i) => x.id === list[i].id && x.hits === list[i].hits) ? prev : list));
        })
        .catch(() => {});
      timer = window.setTimeout(load, REFRESH_MS);
    };
    const changed = (e: Event) => {
      const {slot, id} = (e as CustomEvent).detail;
      if (slot !== sessionId) return;
      ++revision;
      setItems(prev => id == null ? [] : prev.filter(row => row.id !== id));
    };
    const recorded = (e: Event) => {
      if ((e as CustomEvent<number>).detail === sessionId) load();
    };
    window.addEventListener("opennex-history-recorded", recorded);
    window.addEventListener("opennex-history-changed", changed);
    load();
    return () => {
      window.removeEventListener("opennex-history-recorded", recorded);
      window.removeEventListener("opennex-history-changed", changed);
      stale = true;
      window.clearTimeout(timer);
    };
  }, [sessionId, active]);

  const openPalette = () => window.dispatchEvent(new CustomEvent("opennex-run-action", { detail: "historyMenu" }));
  const copy = async (e: HistEntry) => {
    if (!(await copyToClipboard(e.cmd))) {
      window.dispatchEvent(new CustomEvent("opennex-toast", { detail: T.hpCopyError }));
      return;
    }
    setCopied(e.id);
    setTimeout(() => setCopied(null), 1200);
  };
  const remove = async (e: HistEntry) => {
    try {
      if (!await invoke<boolean>("delete_history", { sessionId: String(sessionId), id: e.id })) throw new Error();
      window.dispatchEvent(new CustomEvent("opennex-history-changed", { detail: {slot: sessionId, id: e.id} }));
    } catch { window.dispatchEvent(new CustomEvent("opennex-toast", { detail: T.hpSaveError })); }
  };

  return (
    <div className="h-full min-w-0 overflow-y-auto p-3">
      <div className="w-full min-w-0">
        {items.length === 0 ? (
          <EmptyState
            icon={<FiClock size={18} />}
            text={T.historyEmpty}
            actionLabel={T.openPalette}
            onAction={openPalette}
          />
        ) : (
          <div className="space-y-1">
            <button className="work-search mb-3" onClick={openPalette} title={T.openPalette}>
              <FiSearch size={14}/><span className="truncate">{T.openPalette}</span>
              {loadShortcuts().historyMenu && <kbd>{loadShortcuts().historyMenu}</kbd>}
            </button>
            {items.map((e) => (
              <div
                key={e.id}
                className="group flex items-center gap-3 rounded-md border border-transparent px-3 py-2 transition-colors hover:border-[var(--border)] hover:bg-[var(--bg-hover)]"
              >
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--text-dim)]">{e.cmd}</span>
                <span
                  className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]"
                  title={T.uRunCount}
                >
                  ×{e.hits}
                </span>
                <button
                  className="icon-btn opacity-0 group-hover:opacity-100"
                  title={T.copy}
                  onClick={() => copy(e)}
                >
                  <FiCopy size={13} />
                </button>
                <button
                  className="icon-btn opacity-0 group-hover:opacity-100 hover:!text-[var(--danger)]"
                  title={T.uDeleteRecord}
                  onClick={() => remove(e)}
                >
                  <FiTrash2 size={13} />
                </button>
                {copied === e.id && (
                  <span className="shrink-0 text-[11px] text-[var(--success)]">{T.uCopied}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
