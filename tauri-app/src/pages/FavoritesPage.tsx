import { useI18n } from "../i18n-context";
import { useState } from "react";
import { FiEdit2, FiFolder, FiPlus, FiTrash2 } from "react-icons/fi";
import EmptyState from "../components/EmptyState";

import { FavFolder, withoutCommand, FavoriteConflict, useFolders, newFolderId, persistFolders } from "../favorites";
import PromptDialog from "../components/PromptDialog";
import { confirm } from "../confirm";

/** 收藏指令页：收藏夹（增删改名）+ 每个收藏夹内的指令（增删、点击
 * 插入聚焦终端，不自动执行）。 */
export default function FavoritesPage({ onEdit }: { onEdit: (cmd: string) => void }) {
  const T = useI18n();
  const folders = useFolders();
  const [activeId, setActiveId] = useState<string | null>(folders[0]?.id ?? null);
  const [buf, setBuf] = useState("");
  const [prompt, setPrompt] = useState<{ title: string; value?: string; onOk: (v: string) => void } | null>(null);

  const save = async (next: FavFolder[]) => {
    try {
      await persistFolders(next, folders);
      return true;
    } catch (e) {
      window.dispatchEvent(
        new CustomEvent("opennex-toast", { detail: e instanceof FavoriteConflict ? T.hpConflict : T.hpSaveError }),
      );
      return false;
    }
  };
  const openNewFolder = () =>
    setPrompt({
      title: T.uNewFolder,
      onOk: async (v) => {
        const f: FavFolder = { id: newFolderId(), name: v, items: [] };
        if (!(await save([...folders, f]))) return;
        setActiveId(f.id);
      },
    });
  const active = folders.find((f) => f.id === activeId) ?? folders[0] ?? null;

  const addItem = async () => {
    const v = buf.trim();
    if (!v || !active) return;
    if (!active.items.includes(v) && (await save(folders.map((f) => (f === active ? { ...f, items: [...f.items, v] } : f)))))
      setBuf("");
  };
  const removeItem = async (cmd: string) => {
    if (active && (await confirm({ title: T.uRemoveFromFolder, message: cmd }))) {
      await save(folders.map((f) => (f === active ? withoutCommand(f, cmd) : f)));
    }
  };

  return (
    <div className="flex h-full">
      {/* 收藏夹列表(一个收藏夹都没有时整宽显示空状态,不拆两栏) */}
      {folders.length > 0 && (
        <div className="flex w-44 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-panel)] py-3">
          <div className="flex items-center justify-between px-3 pb-2">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--text-faint)]">{T.uFolders}</span>
            <button className="icon-btn !p-1" title={T.uNewFolder} onClick={openNewFolder}>
              <FiPlus size={13} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-2">
            {folders.map((f) => (
              <div
                key={f.id}
                onClick={() => setActiveId(f.id)}
                className={`group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12px] transition-colors ${
                  active?.id === f.id
                    ? "bg-[var(--accent-dim)] text-[var(--text)]"
                    : "text-[var(--text-dim)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                }`}
              >
                <FiFolder size={12} className="shrink-0 text-[var(--text-faint)]" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">{f.items.length}</span>
                <button
                  className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--accent)]"
                  title={T.uRenameFolder}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPrompt({
                      title: T.uRenameFolder,
                      value: f.name,
                      onOk: (v) => save(folders.map((x) => (x.id === f.id ? { ...x, name: v } : x))),
                    });
                  }}
                >
                  <FiEdit2 size={11} />
                </button>
                <button
                  className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--danger)]"
                  title={T.uDeleteFolder}
                  onClick={async (e) => {
                    e.stopPropagation();
                    // 删除收藏夹连同里面的指令一起没了:先确认。
                    const ok = await confirm({
                      title: T.uDeleteFolder,
                      message: T.uDeleteFolderConfirm.replace("{name}", () => f.name).replace("{n}", String(f.items.length)),
                    });
                    if (!ok) return;
                    const rest = folders.filter((x) => x.id !== f.id);
                    save(rest);
                    if (activeId === f.id) setActiveId(rest[0]?.id ?? null);
                  }}
                >
                  <FiTrash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 指令列表 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 py-5">
        {folders.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              icon={<FiFolder size={18} />}
              text={T.uNewFolderHint}
              actionLabel={T.uNewFolder}
              onAction={openNewFolder}
            />
          </div>
        ) : (
          <div className="mx-auto w-full max-w-[520px]">
            <h2 className="mb-3 truncate text-[15px] font-semibold">{active?.name}</h2>
            {active && (
              <>
                <div className="mb-3 flex gap-2">
                  <input
                    className="dialog-input font-mono"
                    placeholder={T.uAddCommandHint}
                    value={buf}
                    onChange={(e) => setBuf(e.target.value)}
                    onKeyDown={(e) =>
                      !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && e.key === "Enter" && addItem()
                    }
                    style={{ userSelect: "text" }}
                  />
                  <button
                    className="flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] px-2.5 text-[12px] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    onClick={addItem}
                  >
                    <FiPlus size={13} /> {T.uAdd}
                  </button>
                </div>
                <div className="space-y-0.5">
                  {active.items.length === 0 && (
                    <div className="py-6 text-center text-[12px] text-[var(--text-faint)]">{T.uFolderEmpty}</div>
                  )}
                  {active.items.map((cmd, i) => (
                    <div
                      key={`${cmd}-${i}`}
                      onClick={() => onEdit(cmd)}
                      title={T.hpEdit}
                      className="group flex cursor-pointer items-center gap-2 rounded-md border border-transparent px-3 py-1.5 font-mono text-[12px] text-[var(--text-dim)] transition-colors hover:border-[var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {active.details?.find((d) => d.cmd === cmd)?.label || cmd}
                      </span>
                      <button
                        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--danger)]"
                        title={T.uDelete}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeItem(cmd);
                        }}
                      >
                        <FiTrash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {prompt && (
        <PromptDialog
          title={prompt.title}
          defaultValue={prompt.value}
          onOk={(v) => {
            const fn = prompt.onOk;
            setPrompt(null);
            fn(v);
          }}
          onCancel={() => setPrompt(null)}
        />
      )}
    </div>
  );
}
