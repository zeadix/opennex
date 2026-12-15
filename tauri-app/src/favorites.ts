import { useEffect, useState } from "react";

// Favorite-command FOLDERS (egui history_db parity): named folders,
// each holding command items. Persisted in localStorage. The legacy
// flat favorites list (opennex-favorites) is migrated once into a
// default folder.

export type Detail = { cmd: string; label: string; note: string; template: boolean };
export interface FavFolder {
  id: string;
  name: string;
  items: string[];
  details?: Detail[];
}

const KEY = "opennex-fav-folders-v1";
const LEGACY_KEY = "opennex-favorites";

export function loadFolders(): FavFolder[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    // 空数组表示用户已删完收藏夹，不能再次迁移旧数据。
    if (Array.isArray(raw)) {
      return raw.map((f: any) => ({
        id: String(f.id ?? crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`),
        name: String(f.name ?? "收藏夹"),
        items: Array.isArray(f.items) ? [...new Set<string>(f.items.map(String))] : [],
        details: Array.isArray(f.details) ? f.details.filter(validDetail) : undefined,
      }));
    }
  } catch {
    /* fall through to legacy migration */
  }
  // One-time migration of the legacy flat favorites list.
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "null");
    if (Array.isArray(legacy) && legacy.length > 0) {
      const folders: FavFolder[] = [{ id: "fav", name: "收藏", items: legacy.map(String) }];
      writeFolders(folders);
      return folders;
    }
  } catch {
    /* ignore */
  }
  return [];
}

function writeFolders(list: FavFolder[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  window.dispatchEvent(new Event("opennex-folders-changed"));
}

// 常驻的收藏面板与 Alt 浮层共享同一份数据。先写入成功再通知视图。
export function useFolders() {
  const [folders, setFolders] = useState(loadFolders);
  useEffect(() => {
    const refresh = () => setFolders(loadFolders());
    const storage = (e: StorageEvent) => {
      if (e.key === KEY) refresh();
    };
    window.addEventListener("opennex-folders-changed", refresh);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("opennex-folders-changed", refresh);
      window.removeEventListener("storage", storage);
    };
  }, []);
  return folders;
}

export function newFolderId(): string {
  return crypto.randomUUID?.() ?? `folder-${Date.now()}-${Math.random()}`;
}

function validDetail(d: Detail) {
  return (
    d &&
    typeof d.cmd === "string" &&
    typeof d.label === "string" &&
    typeof d.note === "string" &&
    typeof d.template === "boolean"
  );
}

export class FavoriteConflict extends Error {}
export function snapshot(folders: FavFolder[]) {
  return JSON.stringify(folders);
}

export async function persistFolders(list: FavFolder[], expected: FavFolder[]) {
  const update = () => {
    if (snapshot(loadFolders()) !== snapshot(expected)) {
      window.dispatchEvent(new Event("opennex-folders-changed"));
      throw new FavoriteConflict();
    }
    writeFolders(list);
  };
  if (navigator.locks) await navigator.locks.request(KEY, update);
  else update();
}

export function withoutCommand(f: FavFolder, cmd: string) {
  return { ...f, items: f.items.filter((c) => c !== cmd), details: f.details?.filter((d) => d.cmd !== cmd) };
}
export const favoriteJSON = (folders: FavFolder[]) => JSON.stringify({ version: 1, folders }, null, 2);
export function mergeFavorites(existing: FavFolder[], raw: string) {
  const doc = JSON.parse(raw);
  const items = Array.isArray(doc) ? doc : doc.version === 1 && doc.folders;
  if (!Array.isArray(items) || !items.length || items.length > 500) throw Error();
  const next = structuredClone(existing);
  const known = new Map(next.flatMap((f) => (f.details ?? []).map((d) => [d.cmd, d] as const)));
  for (const folder of items) {
    if (
      typeof folder?.name !== "string" ||
      !folder.name.trim() ||
      folder.name.length > 256 ||
      !Array.isArray(folder.items) ||
      folder.items.length > 10000 ||
      (folder.details != null && (!Array.isArray(folder.details) || !folder.details.every(validDetail)))
    )
      throw Error();
    const name = folder.name.trim();
    let f = next.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!f) {
      f = { id: newFolderId(), name, items: [] };
      next.push(f);
    }
    const set = new Set(f.items);
    const details = new Map<string, Detail>(folder.details?.map((d: Detail) => [d.cmd, d]));
    for (const cmd of folder.items) {
      if (typeof cmd !== "string" || !cmd.trim() || cmd.length > 16384) throw Error();
      if (set.has(cmd)) continue;
      set.add(cmd);
      const d = known.get(cmd) ?? details.get(cmd);
      if (d) {
        (f.details ??= []).push(d);
        known.set(cmd, d);
      }
    }
    f.items = [...set];
  }
  if (new Blob([favoriteJSON(next)]).size > 4194304) throw Error();
  return next;
}
