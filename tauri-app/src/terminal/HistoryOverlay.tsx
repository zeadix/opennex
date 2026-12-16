import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  FiChevronDown,
  FiDownload,
  FiUpload,
  FiCheck,
  FiClock,
  FiCopy,
  FiCornerDownLeft,
  FiEdit2,
  FiFolder,
  FiGrid,
  FiPlus,
  FiSearch,
  FiStar,
  FiTerminal,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import { useI18n } from "../i18n-context";
import { fmt } from "../i18n";
import {
  type Detail,
  favoriteJSON,
  mergeFavorites,
  withoutCommand,
  FavoriteConflict,
  type FavFolder,
  newFolderId,
  persistFolders,
  useFolders,
} from "../favorites";
import { invoke } from "./tauri";
import { type InputState, unsafeCommand, focusedSlot, insertCommand, subscribeFocusedSlot } from "./registry";
import { copyToClipboard } from "./clipboard";
import { useHistoryPosition } from "./useHistoryPosition";
import "./history.css";

import { type Entry, type ScopeSlots, mergeEntries, indexCommands, rank, fields, expand } from "./historyModel";
import { loadShortcuts, matchesBinding } from "../shortcuts/shortcuts";
type Dialog =
  | { kind: "editor"; original: string }
  | { kind: "insert"; cmd: string; reason: "remote" | "append" }
  | { kind: "transfer"; title: string; message: string; apply: () => void }
  | { kind: "name"; folder?: FavFolder; cmd?: string }
  | { kind: "save"; cmd: string }
  | { kind: "confirm"; title: string; message: string; apply: () => void };

type Props = {
  scopes: ScopeSlots;
  initial?: string;
  sessionId: number;
  terminalName: string;
  follow: boolean;
  onClose: () => void;
};

export default function HistoryOverlay({ sessionId, terminalName, scopes, initial, follow, onClose }: Props) {
  const T = useI18n();
  const { ref, drag } = useHistoryPosition(sessionId, follow);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const bindings = loadShortcuts();
  const file = useRef<HTMLInputElement>(null);
  const [manage, setManage] = useState(false);
  const [range, setRange] = useState<"local" | "host" | "workspace">("local");
  const [scroll, setScroll] = useState(0);
  const [undo, setUndo] = useState<{ before: FavFolder[]; after: FavFolder[] }>();
  const editBase = useRef<FavFolder[]>([]);
  const [draft, setDraft] = useState<Detail>({ cmd: "", label: "", note: "", template: false });
  const [values, setValues] = useState(new Map<string, string>());
  const params = draft.template ? fields(draft.cmd) : [];
  const resolved = draft.template ? expand(draft.cmd, values) : draft.cmd;
  const incomplete = params.some((k) => !values.get(k)?.trim());
  const [history, setHistory] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const folders = useFolders();
  const [scope, setScope] = useState("all");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [dropTarget, setDropTarget] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const activeFolder = folders.find((f) => f.id === scope);
  useEffect(() => {
    if (!activeFolder && !["all", "history", "stars"].includes(scope)) setScope("stars");
  }, [scope, activeFolder]);
  const commands = useMemo(() => indexCommands(history, folders), [history, folders]);
  const needle = query.trim().toLowerCase();
  const matches = useMemo(
    () => (loading && scope === "all" ? [] : rank(commands, needle)),
    [commands, needle, loading, scope],
  );
  const counts = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of matches) for (const id of item.locations) totals.set(id, (totals.get(id) ?? 0) + 1);
    return totals;
  }, [matches]);
  const shown = useMemo(
    () =>
      matches.filter((row) => {
        if (scope === "history") return !!row.entry;
        if (scope === "stars") return row.locations.length > 0;
        return scope === "all" || (!!activeFolder && row.locations.includes(activeFolder.id));
      }),
    [matches, scope, activeFolder],
  );
  // 始终按指令内容选择，过滤、删除或异步加载后不会保留越界下标。
  const index = Math.max(
    0,
    shown.findIndex((row) => row.cmd === selection),
  );
  const current = shown[index];
  const rowHeight = 31;
  const first = Math.max(0, Math.min(shown.length - 20, Math.floor(scroll / rowHeight) - 5));
  const end = Math.min(shown.length, first + 24);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const item = list.current?.querySelector<HTMLElement>("[aria-selected=true] code");
    const measure = () => setOverflow(!!item && item.scrollWidth > item.clientWidth);
    if (!item) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(item);
    return () => observer.disconnect();
  }, [current, manage, first]);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(undefined), 5000);
    return () => clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    let request = 0;
    const ids = range === "local" ? [sessionId] : scopes[range];
    const refresh = async () => {
      const token = ++request;
      try {
        const groups = await Promise.all(ids.map((id) =>
          invoke<Entry[]>("get_history", { sessionId: String(id), includeRunning: true })
        ));
        if (!groups.every(Array.isArray)) throw Error();
        if (token !== request) return;
        setHistory(mergeEntries(groups));
        setFailed(false);
      } catch {
        if (token === request) setFailed(true);
      } finally {
        if (token === request) setLoading(false);
      }
    };
    const changed = (event: Event) => {
      if (ids.includes((event as CustomEvent<number>).detail)) void refresh();
    };
    window.addEventListener("opennex-history-recorded", changed);
    setLoading(true);
    setFailed(false);
    void refresh();
    return () => {
      ++request;
      window.removeEventListener("opennex-history-recorded", changed);
    };
  }, [sessionId, revision, range, scopes]);

  useLayoutEffect(() => {
    composing.current = false;
    if (dialog) ref.current?.querySelector<HTMLElement>("[data-initial]")?.focus();
    else search.current?.focus();
  }, [dialog]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const unsubscribe = subscribeFocusedSlot(() => {
      if (focusedSlot.value !== sessionId) onClose();
    });
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      unsubscribe();
    };
  }, [sessionId, onClose]);

  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const y = index * rowHeight;
    if (box.scrollTop > y) box.scrollTop = y;
    if (box.scrollTop + box.clientHeight < y + rowHeight) box.scrollTop = y + rowHeight - box.clientHeight;
    setScroll(box.scrollTop);
  }, [index, scope, query, current, manage, overflow]);

  const close = () => {
    onClose();
    if (focusedSlot.value === sessionId) window.dispatchEvent(new Event("opennex-focus-terminal"));
  };
  const edit = (next: Dialog | null) => {
    setNotice("");
    setName(next?.kind === "name" ? (next.folder?.name ?? "") : "");
    setDialog(next);
  };
  const selectScope = (id: string) => {
    if (range !== "local" && id !== "history") {
      setHistory([]);
      setLoading(true);
      setRange("local");
    }
    setScope(id);
    setSelection(null);
    setNotice("");
    search.current?.focus();
  };
  const detailFor = (cmd: string) => folders.flatMap((f) => f.details ?? []).find((d) => d.cmd === cmd);
  const editor = (cmd: string) => {
    editBase.current = folders;
    setValues(new Map());
    setDraft(detailFor(cmd) ?? { cmd, label: "", note: "", template: false });
    edit({ kind: "editor", original: cmd });
  };
  useEffect(() => {
    if (initial) editor(initial);
  }, [initial]);
  const insert = (cmd: string, confirmed?: InputState) => {
    if (pending || composing.current) return;
    if (!dialog && detailFor(cmd)?.template) return editor(cmd);
    const result = insertCommand(sessionId, cmd, confirmed);
    if (result === "ok") close();
    else if (result === "append" || result === "remote") edit({ kind: "insert", cmd, reason: result });
    else
      setNotice(
        result === "unsafe"
          ? T.hpUnsafe
          : result === "broadcast"
            ? T.hpBroadcast
            : result === "busy"
              ? T.hpPrompt
              : T.hpOffline,
      );
  };
  const save = async (next: FavFolder[], reversible = false, expected = folders) => {
    setPending(true);
    try {
      await persistFolders(next, expected);
      edit(null);
      setUndo(reversible ? { before: expected, after: next } : undefined);
      return true;
    } catch (e) {
      setNotice(e instanceof FavoriteConflict ? T.hpConflict : T.hpSaveError);
      return false;
    } finally {
      setPending(false);
    }
  };
  const addTo = (folder: FavFolder, cmd: string) => {
    if (folder.items.includes(cmd)) return;
    const detail = detailFor(cmd);
    save(
      folders.map((f) =>
        f !== folder ? f : { ...f, items: [...f.items, cmd], details: detail ? [...(f.details ?? []), detail] : f.details },
      ),
      true,
    );
  };
  const defaultFolder = (): FavFolder => ({ id: newFolderId(), name: T.uDefaultFolder, items: [] });
  const star = (cmd: string) => {
    if (folders.some((f) => f.items.includes(cmd))) {
      save(
        folders.map((f) => withoutCommand(f, cmd)),
        true,
      );
    } else if (!folders.length) save([{ ...defaultFolder(), items: [cmd] }], true);
    else addTo(folders[0], cmd);
  };
  const saveDraft = () => {
    if (dialog?.kind !== "editor" || !draft.cmd.trim()) return;
    const exists = folders.some((f) => f.items.includes(draft.cmd));
    const next = (folders.length ? folders : [defaultFolder()]).map((f, i) => {
      if (exists ? !f.items.includes(draft.cmd) : i !== 0) return f;
      return {
        ...f,
        items: exists ? f.items : [...f.items, draft.cmd],
        details: [...(f.details ?? []).filter((d) => d.cmd !== draft.cmd), draft],
      };
    });
    save(next, true, editBase.current);
  };
  const copy = async (cmd: string) => {
    if (!(await copyToClipboard(cmd))) {
      setNotice(T.hpCopyError);
      return;
    }
    setCopied(cmd);
    setNotice("");
  };
  const importFile = async (data?: File) => {
    if (!data) return;
    try {
      if (data.size > 4194304) throw Error();
      const next = mergeFavorites(folders, await data.text());
      const count = (fs: FavFolder[]) => fs.reduce((sum, f) => sum + f.items.length, 0);
      edit({
        kind: "transfer",
        title: T.hpImport,
        message: T.hpMerge + " · " + count(folders) + " → " + count(next),
        apply: () => save(next),
      });
    } catch {
      setNotice(T.hpInvalid);
    }
  };
  const exportFile = () =>
    edit({
      kind: "transfer",
      title: T.hpExport,
      message: T.hpPlain,
      apply: async () => {
        setPending(true);
        try {
          const path = await invoke<string>("export_favorites", { data: favoriteJSON(folders) });
          if (!path) throw Error();
          edit(null);
          setNotice(path);
        } catch {
          setNotice(T.hpSaveError);
        } finally {
          setPending(false);
        }
      },
    });
  const submitName = async () => {
    if (dialog?.kind !== "name" || !name.trim()) return;
    const label = name.trim();
    const id = dialog.folder?.id ?? newFolderId();
    if (folders.some((f) => f.id !== id && f.name.toLowerCase() === label.toLowerCase())) {
      setNotice(T.hpDuplicate);
      return;
    }
    const next = dialog.folder
      ? folders.map((f) => (f.id === id ? { ...f, name: label } : f))
      : [
          ...folders,
          {
            id,
            name: label,
            items: dialog.cmd ? [dialog.cmd] : [],
            details: dialog.cmd && detailFor(dialog.cmd) ? [detailFor(dialog.cmd)!] : undefined,
          },
        ];
    if ((await save(next, !!dialog.cmd)) && !dialog.folder && !dialog.cmd) {
      setQuery("");
      selectScope(id);
    }
  };
  const removeFolder = (folder: FavFolder) =>
    edit({
      kind: "confirm",
      title: T.uDeleteFolder,
      message: fmt(T.uDeleteFolderConfirm, { name: folder.name, n: folder.items.length }),
      apply: async () => {
        if (await save(folders.filter((f) => f.id !== folder.id))) selectScope("all");
      },
    });
  const removeFavorite = (folder: FavFolder, cmd: string) =>
    edit({
      kind: "confirm",
      title: T.uRemoveFromFolder,
      message: folder.name + " · " + cmd,
      apply: () => save(folders.map((f) => (f.id === folder.id ? withoutCommand(f, cmd) : f))),
    });
  const removeHistory = async (id?: number) => {
    if (pending) return;
    setPending(true);
    const args = { sessionId: String(sessionId) };
    try {
      if (id == null) await invoke("clear_history", args);
      else if (!(await invoke<boolean>("delete_history", { ...args, id }))) throw new Error();
      setHistory((rows) => rows.filter((r) => r.running || (id != null && r.id !== id)));
      setRevision((v) => v + 1);
      window.dispatchEvent(new CustomEvent("opennex-history-changed", { detail: { slot: sessionId, id } }));
      edit(null);
    } catch {
      setNotice(T.hpSaveError);
    } finally {
      setPending(false);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || composing.current) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (pending) return;
      if (dialog) edit(null);
      else close();
      return;
    }
    if (!dialog && current && e.target === search.current) {
      if (matchesBinding(e.nativeEvent, bindings.paletteEdit)) {
        e.preventDefault();
        if (!e.repeat) editor(current.cmd);
        return;
      }
      if (matchesBinding(e.nativeEvent, bindings.paletteStar)) {
        e.preventDefault();
        if (!e.repeat) star(current.cmd);
        return;
      }
      if (matchesBinding(e.nativeEvent, bindings.paletteCopy)) {
        if (search.current?.selectionStart !== search.current?.selectionEnd || window.getSelection()?.toString()) return;
        e.preventDefault();
        copy(current.cmd);
        return;
      }
    }
    if (e.key === "Tab") {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        return;
      }
      const root = ref.current?.querySelector("[data-history-dialog]") ?? ref.current;
      const stops = Array.from(
        root?.querySelectorAll<HTMLElement>(
          "input:not([hidden]),textarea,select,button:enabled:not([tabindex='-1']),[tabindex='0']",
        ) ?? [],
      );
      if (stops.length) {
        e.preventDefault();
        const i = stops.indexOf(document.activeElement as HTMLElement);
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
      }
      return;
    }
    if (dialog || e.target !== search.current || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const stride = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / rowHeight));
      const next = Math.max(0, Math.min(shown.length - 1, index + (e.key === "PageDown" ? stride : -stride)));
      setSelection(shown[next]?.cmd ?? null);
      setNotice("");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(shown.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
      setSelection(shown[next]?.cmd ?? null);
      setNotice("");
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat && current) insert(current.cmd);
    }
  };

  const sources = [
    { id: "all", label: T.hpAll, icon: FiGrid, count: matches.length },
    { id: "history", label: T.cmdHistory, icon: FiClock, count: matches.filter((r) => r.entry).length },
    { id: "stars", label: T.hpGlobal, icon: FiStar, count: matches.filter((r) => r.locations.length).length },
  ];
  const title = activeFolder?.name ?? sources.find((s) => s.id === scope)?.label ?? T.hpAll;
  const dialogTitle =
    dialog?.kind === "name"
      ? dialog.folder
        ? T.uRenameFolder
        : T.uNewFolder
      : dialog?.kind === "editor"
        ? T.hpEdit
        : dialog?.kind === "insert"
          ? T.hpInsert
          : dialog?.kind === "confirm" || dialog?.kind === "transfer"
            ? dialog.title
            : T.hpStar;
  return createPortal(
    <div
      ref={ref}
      data-testid="history-palette"
      role="dialog"
      aria-label={T.openPalette}
      className="history-pop animate-fade-up fixed"
      onKeyDown={onKey}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        // 工具按钮被点击后保留输入焦点；键盘 Tab 仍然可以访问它们。
        if ((e.target as Element).closest("button")) e.preventDefault();
      }}
      onBlur={(e) => {
        if (e.relatedTarget) return;
        requestAnimationFrame(() => {
          const panel = ref.current;
          if (panel && document.activeElement === document.body) {
            (panel.querySelector<HTMLElement>("[data-initial]") ?? search.current)?.focus();
          }
        });
      }}
    >
      {!follow && (
        <div className="overlay-grip" title={T.uDragPosition} onMouseDown={drag}>
          <i />
        </div>
      )}
      <div className="hp-search">
        <FiSearch size={17} />
        <input
          ref={search}
          value={query}
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-label={scope === "all" ? T.hpFind : title + " · " + T.searchPh}
          aria-expanded="true"
          aria-controls="hp-results"
          aria-autocomplete="list"
          aria-activedescendant={current && index >= first && index < end ? "hp-option-" + index : undefined}
          placeholder={scope === "all" ? T.hpFind : title + " · " + T.searchPh}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelection(null);
            setNotice("");
          }}
        />
        {query && (
          <button
            title={T.clear}
            onClick={() => {
              setQuery("");
              selectScope(scope);
            }}
          >
            <FiX />
          </button>
        )}
        <span className="hp-target" title={T.uCurrentTerminal + " · " + terminalName}>
          <FiTerminal size={14} />
          <span>{terminalName}</span>
        </span>
        <button title={T.uClose} onClick={close}>
          <FiX size={16} />
        </button>
      </div>
      <div className="hp-tabs">
        {sources.map(({ id, icon: Icon, label, count }) => (
          <button key={id} data-source={id} aria-pressed={scope === id} onClick={() => selectScope(id)}>
            <Icon />
            {label}
            <small>{count}</small>
          </button>
        ))}
        <button
          title={T.hpManage}
          aria-pressed={manage}
          onClick={() => {
            setManage(!manage);
            selectScope(activeFolder ? "stars" : scope);
          }}
        >
          <FiFolder />
          {T.uFolders}
          <FiChevronDown />
        </button>
      </div>
      <div className="hp-body" style={{ "--hp-row": rowHeight + "px" } as React.CSSProperties}>
        {manage && (
          <div className="hp-side">
            <div className="hp-section">
              <span>{T.uFolders}</span>
              <button title={T.uNewFolder} onClick={() => edit({ kind: "name" })}>
                <FiPlus size={15} />
              </button>
            </div>
            {folders.length === 0 && (
              <button className="hp-add" onClick={() => edit({ kind: "name" })}>
                {T.uNewFolder}
              </button>
            )}
            {folders.map((f) => (
              <button
                key={f.id}
                data-folder={f.id}
                title={f.name}
                aria-pressed={scope === f.id}
                className={dropTarget === f.id ? "is-drop" : ""}
                onClick={() => selectScope(f.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropTarget(f.id);
                }}
                onDragLeave={() => setDropTarget("")}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropTarget("");
                  const cmd = e.dataTransfer.getData("text/opennex-cmd");
                  if (commands.some((row) => row.cmd === cmd)) addTo(f, cmd);
                }}
              >
                <FiFolder />
                <span>{f.name}</span>
                <small>{counts.get(f.id) ?? 0}</small>
              </button>
            ))}
            <div className="hp-files">
              <input
                hidden
                ref={file}
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  importFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <button onClick={() => file.current?.click()}>
                <FiUpload />
                {T.hpImport}
              </button>
              <button disabled={!folders.length} onClick={exportFile}>
                <FiDownload />
                {T.hpExport}
              </button>
            </div>
          </div>
        )}
        <div className="hp-main">
          {(activeFolder || scope === "history") && (
            <div className="hp-section">
              <span aria-live="polite">
                {title} · {shown.length}
              </span>
              {scope === "history" && (
                <select
                  value={range}
                  aria-label={T.cmdHistory}
                  onChange={(e) => {
                    setHistory([]);
                    setLoading(true);
                    setSelection(null);
                    setRange(e.target.value as typeof range);
                  }}
                >
                  <option value="local">
                    {T.hpLocal} · {terminalName}
                  </option>
                  <option value="host">
                    {T.hpHost} · {scopes.hostLabel || T.hpMachine}
                  </option>
                  <option value="workspace">
                    {T.hpSpace} · {scopes.workspace.length}
                  </option>
                </select>
              )}
              {scope === "history" && range === "local" && (
                <button
                  title={T.uClearHistory}
                  disabled={!history.some((entry) => entry.hits > 0)}
                  onClick={() =>
                    edit({
                      kind: "confirm",
                      title: T.uClearHistory,
                      message: T.uClearHistoryConfirm,
                      apply: () => removeHistory(),
                    })
                  }
                >
                  <FiTrash2 />
                  {T.clear}
                </button>
              )}
              {activeFolder && (
                <>
                  <button title={T.uRenameFolder} onClick={() => edit({ kind: "name", folder: activeFolder })}>
                    <FiEdit2 />
                  </button>
                  <button title={T.uDeleteFolder} onClick={() => removeFolder(activeFolder)}>
                    <FiTrash2 />
                  </button>
                </>
              )}
            </div>
          )}
          {failed && (
            <div className="hp-error" role="alert">
              {T.hpLoadError}
              <button
                onClick={() => {
                  search.current?.focus();
                  setRevision((v) => v + 1);
                }}
              >
                {T.uRetry}
              </button>
            </div>
          )}
          <div
            id="hp-results"
            role="listbox"
            aria-label={title}
            ref={list}
            onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
          >
            <div aria-hidden style={{ height: first * rowHeight }} />
            {shown.slice(first, end).map(({ cmd, entry, locations, label, note }, offset) => {
              const i = first + offset;
              const start = needle ? cmd.toLowerCase().indexOf(needle) : -1;
              return (
                <div
                  aria-posinset={i + 1}
                  aria-setsize={shown.length}
                  key={cmd}
                  id={"hp-option-" + i}
                  role="option"
                  aria-selected={index === i}
                  title={cmd}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/opennex-cmd", cmd)}
                  onDragEnd={() => setDropTarget("")}
                  onClick={() => {
                    setSelection(cmd);
                    setNotice("");
                    search.current?.focus();
                  }}
                  onDoubleClick={() => insert(cmd)}
                >
                  {locations.length ? <FiStar className="hp-star" fill="currentColor" /> : <FiTerminal />}
                  {label && <b title={note}>{label}</b>}
                  <code>
                    {start < 0 ? (
                      cmd
                    ) : (
                      <>
                        {cmd.slice(0, start)}
                        <mark>{cmd.slice(start, start + needle.length)}</mark>
                        {cmd.slice(start + needle.length)}
                      </>
                    )}
                  </code>
                  <div
                    className="hp-row-actions"
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <button tabIndex={-1} aria-label={T.hpEdit} onClick={() => editor(cmd)}>
                      <FiEdit2 />
                    </button>
                    <button tabIndex={-1} aria-label={T.copy} onClick={() => copy(cmd)}>
                      {cmd === copied ? <FiCheck /> : <FiCopy />}
                    </button>
                    <button tabIndex={-1} aria-label={T.hpStar} onClick={() => star(cmd)}>
                      <FiStar fill={locations.length ? "currentColor" : "none"} />
                    </button>
                  </div>
                  {entry?.running ? <small>{T.uRunning}</small> : entry && <small title={T.uRunCount}>×{entry.hits}</small>}
                </div>
              );
            })}
            <div aria-hidden style={{ height: (shown.length - end) * rowHeight }} />
          </div>
          {!current && !failed && (
            <div className="hp-empty">
              {loading
                ? T.uLoading
                : needle
                  ? T.noResults
                  : scope === "all" || scope === "history"
                    ? T.historyEmpty
                    : T.hpEmpty}
              {needle && (
                <button
                  onClick={() => {
                    setQuery("");
                    selectScope(scope);
                  }}
                >
                  {T.clear}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {current && (overflow || current.note || unsafeCommand(current.cmd)) && (
        <div className="hp-preview">
          <code key={current.cmd} tabIndex={0}>
            {current.cmd}
          </code>
          {current.note && <span>{current.note}</span>}
        </div>
      )}
      <div className="hp-footer">
        {notice && !dialog ? (
          <span role="alert" title={notice}>
            {notice}
          </span>
        ) : (
          <span>
            <kbd>↑↓</kbd>
            {T.hpSelect}
            <kbd>{bindings.paletteEdit}</kbd>
            {T.hpEdit}
            <kbd>Esc</kbd>
            {T.uClose}
          </span>
        )}
        {undo && !notice && (
          <button className="hp-undo" onClick={() => save(undo.before, false, undo.after)}>
            {T.hpUndo}
          </button>
        )}
        {current && (
          <div className="hp-tools">
            <button title={T.hpEdit} onClick={() => editor(current.cmd)}>
              <FiEdit2 />
            </button>
            <button
              title={T.copy}
              aria-keyshortcuts={bindings.paletteCopy.replace("Ctrl", "Control")}
              onClick={() => copy(current.cmd)}
            >
              {copied === current.cmd ? <FiCheck /> : <FiCopy />}
            </button>
            <button
              aria-keyshortcuts={bindings.paletteStar.replace("Ctrl", "Control")}
              title={current.locations.length ? T.hpUnstar : T.hpStar}
              aria-pressed={!!current.locations.length}
              onClick={() => star(current.cmd)}
            >
              <FiStar fill={current.locations.length ? "currentColor" : "none"} />
            </button>
            <button title={T.uFolders} onClick={() => edit({ kind: "save", cmd: current.cmd })}>
              <FiChevronDown />
            </button>
            {activeFolder ? (
              <button title={T.uRemoveFromFolder} onClick={() => removeFavorite(activeFolder, current.cmd)}>
                <FiX />
              </button>
            ) : (
              current.entry && !current.entry.running &&
              scope !== "stars" &&
              range === "local" && (
                <button
                  title={T.uDeleteRecord}
                  onClick={() =>
                    edit({
                      kind: "confirm",
                      title: T.uDeleteRecord,
                      message: current.cmd,
                      apply: () => removeHistory(current.entry!.id),
                    })
                  }
                >
                  <FiTrash2 />
                </button>
              )
            )}
          </div>
        )}
        <button
          className="hp-insert"
          disabled={!current || pending}
          title={T.hpNote}
          onClick={() => current && (unsafeCommand(current.cmd) ? copy(current.cmd) : insert(current.cmd))}
        >
          {current && unsafeCommand(current.cmd) ? T.hpCopyOnly : T.hpOnly}
          <FiCornerDownLeft />
        </button>
      </div>
      {dialog && (
        <div
          className="hp-shade"
          onMouseDown={(e) => {
            if (!pending && e.target === e.currentTarget) edit(null);
          }}
        >
          <section
            data-history-dialog
            role={dialog.kind === "confirm" ? "alertdialog" : "dialog"}
            aria-label={dialogTitle}
            aria-modal="true"
          >
            <strong>{dialogTitle}</strong>
            {dialog.kind === "name" && (
              <input
                data-initial
                className="dialog-input"
                value={name}
                aria-label={T.uFolderName}
                placeholder={T.uFolderName}
                onChange={(e) => {
                  setName(e.target.value);
                  setNotice("");
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !composing.current &&
                    !e.nativeEvent.isComposing &&
                    e.nativeEvent.keyCode !== 229
                  ) {
                    e.preventDefault();
                    submitName();
                  }
                }}
              />
            )}
            {(dialog.kind === "confirm" || dialog.kind === "transfer") && <p>{dialog.message}</p>}
            {dialog.kind === "insert" && (
              <>
                <p>{dialog.reason === "append" ? T.hpAppend : T.hpRemote}</p>
                <code>{dialog.cmd}</code>
              </>
            )}
            {dialog.kind === "editor" && (
              <>
                <textarea
                  data-initial
                  className="dialog-input"
                  value={draft.cmd}
                  aria-label={T.hpEdit}
                  spellCheck={false}
                  onChange={(e) => setDraft({ ...draft, cmd: e.target.value })}
                />
                <div className="hp-meta">
                  <input
                    className="dialog-input"
                    placeholder={T.hpLabel}
                    value={draft.label}
                    onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                  />
                  <input
                    className="dialog-input"
                    placeholder={T.hpMemo}
                    value={draft.note}
                    onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                  />
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.template}
                    onChange={(e) => setDraft({ ...draft, template: e.target.checked })}
                  />{" "}
                  {T.hpTemplate} <code>{"{host} {port}"}</code>
                </label>
                {params.map((k) => (
                  <label key={k}>
                    {k}
                    <input
                      className="dialog-input"
                      autoComplete="off"
                      value={values.get(k) ?? ""}
                      onChange={(e) => setValues(new Map(values).set(k, e.target.value))}
                    />
                  </label>
                ))}
                {params.length > 0 && <code>{resolved}</code>}
              </>
            )}
            {dialog.kind === "save" && (
              <div className="hp-destinations">
                {folders.map((f) => {
                  const saved = f.items.includes(dialog.cmd);
                  return (
                    <button
                      key={f.id}
                      aria-pressed={saved}
                      title={saved ? T.uRemoveFromFolder : T.hpStar}
                      onClick={() => (saved ? removeFavorite(f, dialog.cmd) : addTo(f, dialog.cmd))}
                    >
                      <FiFolder />
                      {f.name}
                      {saved && <FiCheck />}
                    </button>
                  );
                })}
                <button onClick={() => edit({ kind: "name", cmd: dialog.cmd })}>
                  <FiPlus />
                  {T.uNewFolder}
                </button>
              </div>
            )}
            {notice && <span role="alert">{notice}</span>}
            <div className="hp-actions">
              <button data-initial={dialog.kind !== "name" || undefined} disabled={pending} onClick={() => edit(null)}>
                {T.cancel}
              </button>
              {dialog.kind === "editor" && (
                <>
                  <button disabled={incomplete} onClick={() => copy(resolved)}>
                    {T.copy}
                  </button>
                  <button disabled={!draft.cmd.trim() || pending} onClick={saveDraft}>
                    {T.hpStar}
                  </button>
                  <button
                    className="hp-insert"
                    disabled={incomplete || unsafeCommand(resolved)}
                    onClick={() => insert(resolved)}
                  >
                    {T.hpInsert}
                  </button>
                </>
              )}
              {dialog.kind === "transfer" && (
                <button className="hp-insert" disabled={pending} onClick={dialog.apply}>
                  {T.ok}
                </button>
              )}
              {dialog.kind === "insert" && (
                <button className="hp-insert" onClick={() => insert(dialog.cmd, dialog.reason)}>
                  {T.hpInsert}
                </button>
              )}
              {dialog.kind === "name" && (
                <button className="hp-insert" disabled={!name.trim()} onClick={submitName}>
                  {T.save}
                </button>
              )}
              {dialog.kind === "confirm" && (
                <button className="hp-delete" disabled={pending} onClick={dialog.apply}>
                  {T.ok}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>,
    document.body,
  );
}
