import ToolPanel from "../components/ToolPanel";
import { useI18n } from "../i18n-context";
import { useEffect, useState, useSyncExternalStore } from "react";
import { FiTerminal, FiCheck, FiClock, FiCopy, FiTrash2, FiSearch } from "react-icons/fi";
import { confirm } from "../confirm";
import { loadShortcuts } from "../shortcuts/shortcuts";
import EmptyState from "../components/EmptyState";
import { invoke } from "../terminal/tauri";
import { getFocusedSlot, subscribeFocusedSlot } from "../terminal/registry";
import { copyToClipboard } from "../terminal/clipboard";

import type { Entry as HistEntry } from "../terminal/historyModel";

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
  const [query, setQuery] = useState("");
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
      invoke<HistEntry[]>("get_history", { sessionId: String(sessionId), includeRunning: true })
        .then((list) => {
          if (stale || request !== revision) return;
          // 内容没变就沿用旧数组,不触发无谓的重绘。
          setItems((prev) =>
            prev.length === list.length &&
            prev.every(
              (x, i) =>
                x.id === list[i].id &&
                x.hits === list[i].hits &&
                x.running === list[i].running &&
                x.cmd === list[i].cmd,
            )
              ? prev
              : list,
          );
        })
        .catch(() => {});
      timer = window.setTimeout(load, REFRESH_MS);
    };
    const changed = (e: Event) => {
      const { slot, id } = (e as CustomEvent).detail;
      if (slot !== sessionId) return;
      ++revision;
      setItems((prev) => prev.filter((row) => row.running || (id != null && row.id !== id)));
      load();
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
    if (!(await confirm({ title: T.uDeleteRecord, message: e.cmd }))) return;
    try {
      if (!(await invoke<boolean>("delete_history", { sessionId: String(sessionId), id: e.id }))) throw new Error();
      window.dispatchEvent(new CustomEvent("opennex-history-changed", { detail: { slot: sessionId, id: e.id } }));
    } catch {
      window.dispatchEvent(new CustomEvent("opennex-toast", { detail: T.hpSaveError }));
    }
  };

  const needle = query.trim().toLowerCase();
  const shown = items.filter((e) => e.cmd.toLowerCase().includes(needle));
  return (
    <ToolPanel
      title={T.history}
      icon={FiClock}
      actions={
        <span className="tool-sub">
          {T.uCurrentTerminal} #{sessionId}
        </span>
      }
    >
      <div className="tool-body">
        <div className="tool-stack">
          {!items.length ? (
            <EmptyState
              icon={<FiClock size={21} />}
              text={T.historyEmpty}
              actionLabel={T.openPalette}
              onAction={openPalette}
            />
          ) : (
            <>
              <label className="tool-input">
                <FiSearch size={15} />
                <input
                  type="search"
                  aria-label={T.history}
                  placeholder={T.searchPh}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <span>{shown.length}</span>
              </label>
              <button className="tool-btn" onClick={openPalette}>
                {T.openPalette}
                {loadShortcuts().historyMenu && (
                  <kbd className="tool-count ml-auto">{loadShortcuts().historyMenu}</kbd>
                )}
              </button>
              <div className="tool-list">
                {!shown.length && <p className="tool-sub text-center">{T.noResults}</p>}
                {shown.map((e) => (
                  <div key={e.id} className="tool-row tool-item history-item">
                    <FiTerminal size={14} />
                    <span className="tool-command" title={e.cmd}>
                      {e.cmd}
                    </span>
                    <span className="tool-count" title={e.running ? T.uRunning : T.uRunCount}>
                      {e.running ? T.uRunning : "×" + e.hits}
                    </span>
                    <button
                      className="icon-btn"
                      title={copied === e.id ? T.uCopied : T.copy}
                      onClick={() => copy(e)}
                    >
                      {copied === e.id ? <FiCheck size={14} color="var(--success)" /> : <FiCopy size={14} />}
                    </button>
                    {!e.running && (
                      <button className="icon-btn tool-danger" title={T.uDeleteRecord} onClick={() => remove(e)}>
                        <FiTrash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </ToolPanel>
  );
}
