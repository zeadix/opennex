import type { FavFolder } from "../favorites";
import type { Workspace } from "../workspaces";

export type Entry = { id: number; cmd: string; hits: number; running?: boolean; usedAt?: number };
export type ScopeSlots = { workspace: number[]; host: number[]; hostLabel: string };

// 只聚合仍在布局中的会话。SSH 配置使用账号、主机和端口，不根据标签名猜测。
export function historyScopes(slot: number, active: number, live: any, workspaces: Workspace[]): ScopeSlots {
  const slots = new Map<number, { ws: number; host: string }>();
  function visit(node: any, ws: number) {
    if (node?.component === "termpane" && node.config?.slot) {
      const args = node.config.command;
      const host = args?.[0] === "ssh" && args[1] === "-p" ? args[3] + ":" + args[2] : "";
      slots.set(Number(node.config.slot), { ws, host });
    }
    node?.children?.forEach((child: unknown) => visit(child, ws));
  }
  for (const ws of workspaces) if (!ws.locked) visit((ws.id === active ? live : ws.termJson)?.layout, ws.id);
  const hostLabel = slots.get(slot)?.host ?? "";
  if (!slots.has(slot)) slots.set(slot, { ws: active, host: hostLabel });
  return {
    workspace: [...slots.keys()].filter((k) => slots.get(k)?.ws === active),
    host: [...slots.keys()].filter((k) => slots.get(k)?.host === hostLabel),
    hostLabel,
  };
}

export function mergeEntries(groups: Entry[][]) {
  const result = new Map<string, Entry>();
  for (const row of groups.flat()) {
    const prev = result.get(row.cmd);
    if (!prev) result.set(row.cmd, { ...row });
    else {
      prev.hits += row.hits;
      if (row.running) prev.running = true;
      prev.usedAt = Math.max(prev.usedAt ?? 0, row.usedAt ?? 0);
    }
  }
  return [...result.values()].sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0));
}

export function indexCommands(history: Entry[], folders: FavFolder[]) {
  type Row = { cmd: string; entry?: Entry; locations: string[]; label?: string; note?: string };
  const commands = new Map<string, Row>();
  for (const entry of history) commands.set(entry.cmd, { cmd: entry.cmd, entry, locations: [] });
  for (const folder of folders) {
    const details = new Map(folder.details?.map((d) => [d.cmd, d]));
    for (const cmd of folder.items) {
      const row: Row = commands.get(cmd) ?? { cmd, locations: [] };
      if (!row.locations.includes(folder.id)) row.locations.push(folder.id);
      const meta = details.get(cmd);
      if (meta) {
        row.label = meta.label;
        row.note = meta.note;
      }
      commands.set(cmd, row);
    }
  }
  return [...commands.values()].map((row) => ({
    ...row,
    text: [row.cmd, row.label, row.note].join(" ").toLowerCase(),
    initials: row.cmd
      .toLowerCase()
      .split(/[^\p{L}\d]+/u)
      .map((w) => w[0])
      .join(""),
  }));
}

export function rank(rows: ReturnType<typeof indexCommands>, query: string) {
  if (!query) return rows;
  const parts = query.split(/\s+/);
  return rows
    .flatMap((row, i) => {
      const at = row.text.indexOf(query);
      const match =
        at === 0
          ? 100
          : at > 0
            ? 80
            : parts.every((p) => row.text.includes(p))
              ? 60
              : parts.length === 1 && query.length >= 2 && row.initials.includes(query)
                ? 40
                : 0;
      if (!match) return [];
      const score =
        match + (row.locations.length ? 4 : 0) + Math.min(6, Math.log2(1 + (row.entry?.hits ?? 0))) + 6 / (1 + i / 15);
      return [{ row, score }];
    })
    .sort((a, b) => b.score - a.score)
    .map((m) => m.row);
}

// 不解析 shell 变量或 JSON。只有明确标为模板的收藏才展开占位符。
const placeholder = /(?<!\$)\{([\p{L}_][\p{L}\d_]*)\}/gu;
export function fields(text: string) {
  return [...new Set(Array.from(text.matchAll(placeholder), (m) => m[1]))];
}
export function expand(text: string, values: Map<string, string>) {
  return text.replace(placeholder, (raw, key) => values.get(key) || raw);
}
