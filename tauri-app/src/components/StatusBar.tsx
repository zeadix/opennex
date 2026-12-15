import { useEffect, useState, useSyncExternalStore } from "react";
import type { Model, TabNode } from "flexlayout-react";
import { FiActivity, FiFolder, FiTerminal, FiMonitor, FiChevronDown } from "react-icons/fi";
import { subscribeFocusedSlot, getFocusedSlot } from "../terminal/registry";
import { invoke } from "../terminal/tauri";
import { progStem } from "../dock/model";
import { useI18n } from "../i18n-context";

const platform = /Windows/i.test(navigator.userAgent) ? "Windows" : /Macintosh/i.test(navigator.userAgent) ? "macOS" : "Linux";

type Stats = {cpuPct: number; memUsedGb: number};
export default function StatusBar({ model, cwdMap, resolved, locked, workspace, onMonitor, onPick }: {
  model: Model; cwdMap: Record<string, string>; resolved: string; locked: boolean;
  onPick: (rect: DOMRect) => void;
  workspace?: string; onMonitor: () => void;
}) {
  const T = useI18n();
  const slot = useSyncExternalStore(subscribeFocusedSlot, getFocusedSlot);
  const node = model.getNodeById("term-" + slot) as TabNode | undefined;
  const config = node?.getConfig();
  const [stats, setStats] = useState<Stats>();
  const [samples, setSamples] = useState<number[]>([]);
  useEffect(() => {
    let stopped = false;
    let timer: number;
    const poll = async () => {
      if (!document.hidden) {
        const data = await invoke<Stats>("system_stats").catch(() => null);
        if (!stopped && data && Number.isFinite(data.cpuPct)) setSamples(prev => [...prev.slice(-19), data.cpuPct]);
        if (!stopped) setStats(data && Number.isFinite(data.cpuPct) && Number.isFinite(data.memUsedGb) ? data : undefined);
      }
      if (!stopped) timer = window.setTimeout(poll, 4000);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  return <footer className="work-status">
    <span className="status-system" title={workspace}><FiMonitor/>{platform}</span>
    {!locked && node && <>
      <button className="status-shell" title={T.newTerminalPick} onClick={e=>onPick(e.currentTarget.getBoundingClientRect())}><FiTerminal />{progStem(node.getExtraData().shell || config?.command?.[0] || config?.shell || resolved)}<FiChevronDown size={11}/></button>
      {cwdMap[slot] && <><FiFolder /><span className="truncate" title={cwdMap[slot]}>{cwdMap[slot]}</span></>}
    </>}
    <button className="status-monitor" title={T.sysmon} onClick={onMonitor}>
      {samples.length > 1 ? <svg width="52" height="16" viewBox="0 0 52 16" aria-hidden="true">
        <polyline fill="none" stroke="currentColor" strokeWidth="1.4" points={samples.map((v,i) =>
          (i*52/(samples.length-1)) + "," + (15-Math.min(14,v*0.14))).join(" ")} />
      </svg> : <FiActivity />}
      {stats ? 'CPU ' + Math.round(stats.cpuPct) + '% · ' + T.uMemory + ' ' + stats.memUsedGb.toFixed(1) + ' GB' : T.sysmon}
    </button>
    UTF-8
  </footer>;
}
