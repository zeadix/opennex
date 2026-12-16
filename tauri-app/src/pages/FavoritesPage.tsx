import { createPortal } from "react-dom";
import ToolPanel from "../components/ToolPanel";
import { useI18n } from "../i18n-context";
import { useState } from "react";
import { FiStar, FiTerminal, FiEdit2, FiFolder, FiPlus, FiTrash2 } from "react-icons/fi";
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
    if (
      !active.items.includes(v) &&
      (await save(folders.map((f) => (f === active ? { ...f, items: [...f.items, v] } : f))))
    )
      setBuf("");
  };
  const removeItem = async (cmd: string) => {
    if (active && (await confirm({ title: T.uRemoveFromFolder, message: cmd }))) {
      await save(folders.map((f) => (f === active ? withoutCommand(f, cmd) : f)));
    }
  };

  const removeFolder = async (folder: FavFolder) => {
    if (
      !(await confirm({
        title: T.uDeleteFolder,
        message: T.uDeleteFolderConfirm
          .replace("{name}", () => folder.name)
          .replace("{n}", String(folder.items.length)),
      }))
    )
      return;
    const rest = folders.filter((f) => f.id !== folder.id);
    if (await save(rest)) setActiveId(rest[0]?.id ?? null);
  };

  return (
    <ToolPanel
      title={T.favorites}
      icon={FiStar}
      actions={
        active && (
          <button
            className="tool-btn tool-new"
            title={T.uNewFolder}
            aria-label={T.uNewFolder}
            onClick={openNewFolder}
          >
            <FiPlus size={14} />
            <span>{T.uNewFolder}</span>
          </button>
        )
      }
    >
      <div className="tool-body">
        {!active ? (
          <EmptyState
            icon={<FiFolder size={21} />}
            text={T.uNewFolderHint}
            actionLabel={T.uNewFolder}
            onAction={openNewFolder}
          />
        ) : (
          <div className="tool-stack">
            <div className="tool-row">
              <FiFolder size={16} color="var(--accent)" />
              <select
                className="tool-select flex-1"
                aria-label={T.uFolders}
                value={active.id}
                onChange={(e) => setActiveId(e.target.value)}
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} · {f.items.length}
                  </option>
                ))}
              </select>
              <button
                className="icon-btn"
                title={T.uRenameFolder}
                onClick={() =>
                  setPrompt({
                    title: T.uRenameFolder,
                    value: active.name,
                    onOk: (v) => save(folders.map((f) => (f.id === active.id ? { ...f, name: v } : f))),
                  })
                }
              >
                <FiEdit2 size={14} />
              </button>
              <button className="icon-btn tool-danger" title={T.uDeleteFolder} onClick={() => removeFolder(active)}>
                <FiTrash2 size={14} />
              </button>
            </div>
            <div className="tool-row">
              <input
                className="dialog-input flex-1 font-mono"
                placeholder={T.uAddCommandHint}
                aria-label={T.uAddCommandHint}
                value={buf}
                onChange={(e) => setBuf(e.target.value)}
                onKeyDown={(e) => {
                  if (!e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && e.key === "Enter")
                    void addItem();
                }}
              />
              <button
                className="tool-btn tool-primary"
                disabled={!buf.trim() || active.items.includes(buf.trim())}
                onClick={addItem}
              >
                <FiPlus size={14} />
                {T.uAdd}
              </button>
            </div>
            <div className="tool-list">
              {!active.items.length && <p className="tool-sub">{T.uFolderEmpty}</p>}
              {active.items.map((cmd) => {
                const label = active.details?.find((d) => d.cmd === cmd)?.label;
                return (
                  <div key={cmd} className="tool-row tool-item">
                    <FiTerminal size={14} />
                    <button title={T.hpEdit} className="tool-command" onClick={() => onEdit(cmd)}>
                      {label && <strong className="block font-sans">{label}</strong>}
                      {cmd}
                    </button>
                    <button
                      className="icon-btn tool-danger"
                      title={T.uRemoveFromFolder}
                      onClick={() => removeItem(cmd)}
                    >
                      <FiTrash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {prompt &&
        createPortal(
          <PromptDialog
            title={prompt.title}
            defaultValue={prompt.value}
            onOk={(v) => {
              const fn = prompt.onOk;
              setPrompt(null);
              fn(v);
            }}
            onCancel={() => setPrompt(null)}
          />,
          document.body,
        )}
    </ToolPanel>
  );
}
