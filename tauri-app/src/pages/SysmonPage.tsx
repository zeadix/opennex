import { useI18n } from '../i18n-context';
import { useEffect, useRef, useState } from "react";
import { FiCpu, FiTerminal, FiGrid } from "react-icons/fi";
import { invoke } from "../terminal/tauri";
import { focusedSlot } from "../terminal/registry";

interface Stat {
  cpu: number;
  mem: number;
  /** 进程树里的进程数(后端较新版本才有)。 */
  procs?: number;
}

interface Stats {
  focused: Stat | null;
  workspace: Stat | null;
  app: Stat | null;
}

function fmtMem(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

const MAX_POINTS = 60;

/** 曲线图（官网监控面板样式）：accent 折线 + 近 60 个采样点，过热转 danger。 */
function Sparkline({ points, hot }: { points: number[]; hot: boolean }) {
  const T = useI18n();
  const w = 240;
  const h = 44;
  if (points.length < 2) {
    // 还没有足够采样点:框内写明状态,不留一个像坏了的黑框。
    return (
      <div className="flex h-12 w-full items-center justify-center rounded-md bg-[var(--bg)] text-[11px] text-[var(--text-faint)]">
        {T.uLoading}
      </div>
    );
  }
  const max = Math.max(100, ...points);
  const step = w / (MAX_POINTS - 1);
  const path = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(h - (p / max) * (h - 8) - 4).toFixed(1)}`)
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="h-12 w-full rounded-md border border-[var(--bg-active)] bg-[var(--bg)]"
    >
      <path
        d={path}
        fill="none"
        stroke={hot ? "var(--danger)" : "var(--accent)"}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** 视图 > 系统资源: three rows sampled every 2s — the focused terminal's
 * process tree, the active workspace's terminals, and every terminal in
 * every workspace. 面板是常驻的 dock 标签页:`active` 为假(藏在标签组
 * 背后)时不采样。 */
export default function SysmonPage({ active, getWsSlots }: { active: boolean; getWsSlots: () => number[] }) {
  const T = useI18n();
  const [data, setData] = useState<Stats | null>(null);
  const wsRef = useRef(getWsSlots);
  wsRef.current = getWsSlots;
  // CPU 采样历史（每 scope 最近 60 个点），驱动曲线图。
  const histRef = useRef<Record<"focused" | "workspace" | "app", number[]>>({
    focused: [], workspace: [], app: [],
  });

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      // Session SLOT ids (strings) — the backend maps them to shell pids.
      const focused = focusedSlot.value ? [String(focusedSlot.value)] : [];
      const workspace = wsRef.current().map(String);
      try {
        const s = await invoke<Stats>("resource_stats", { focused, workspace });
        if (!alive) return;
        const push = (k: "focused" | "workspace" | "app", v: number | null | undefined) => {
          histRef.current[k] = [...(histRef.current[k] ?? []), v ?? 0].slice(-MAX_POINTS);
        };
        push("focused", s?.focused?.cpu ?? null);
        push("workspace", s?.workspace?.cpu ?? null);
        push("app", s?.app?.cpu ?? null);
        setData(s ?? null);
      } catch {
        /* 采样暂不可用:保留上一帧 */
      }
      // 上一轮回来之后才排下一轮:进程树巨大时后端一轮采样可能比间隔还慢,
      // 用 setInterval 会让请求越积越多。
      if (alive) timer = window.setTimeout(tick, 2000);
    };
    if (active) void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [active]);

  const rows: { key: "focused" | "workspace" | "app"; label: string; icon: JSX.Element; stat: Stat | null }[] = [
    { key: "focused", label: T.uCurrentTerminal, icon: <FiTerminal size={14} />, stat: data?.focused ?? null },
    { key: "workspace", label: T.uCurrentWorkspace, icon: <FiGrid size={14} />, stat: data?.workspace ?? null },
    { key: "app", label: T.uGlobal, icon: <FiCpu size={14} />, stat: data?.app ?? null },
  ];

  return (
    <div className="h-full min-w-0 overflow-y-auto p-3">
      <div className="w-full min-w-0">
        <p className="mb-4 text-[11px] text-[var(--text-faint)]">
          {T.uResourceHint}
        </p>
        <div className="space-y-3">
          {rows.map((r) => {
            const cpu = r.stat?.cpu ?? null;
            const hot = (cpu ?? 0) >= 80;
            const points = histRef.current[r.key] ?? [];
            return (
              <div key={r.key} className="card-glow rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
                <div className="mb-2 flex items-center gap-2 text-[12.5px] font-semibold">
                  <span className="text-[var(--text-dim)]">{r.icon}</span>
                  {r.label}
                  {r.stat ? (
                    <span
                      className="ml-auto font-mono text-[13px] font-bold"
                      style={{ color: hot ? "var(--danger)" : "var(--accent)" }}
                    >
                      CPU {cpu!.toFixed(1)}%
                    </span>
                  ) : (
                    <span className="ml-auto font-mono text-[12px] text-[var(--text-faint)]">—</span>
                  )}
                </div>
                <Sparkline points={points} hot={hot} />
                <div className="mt-2 flex justify-between font-mono text-[11px] text-[var(--text-dim)]">
                  <span>{T.uMemory} {r.stat ? fmtMem(r.stat.mem) : "—"}</span>
                  {r.stat?.procs != null && (
                    <span title={T.uResourceHint}>{T.uProcesses.replace("{n}", String(r.stat.procs))}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
