import { useLayoutEffect, useRef } from "react";
import { FiBox, FiColumns, FiSquare, FiLayout, FiServer, FiStar, FiTerminal, FiX } from "react-icons/fi";
import { useI18n } from "../i18n-context";
import type { SshHost } from "../pages/SshPage";
import { shellKey, type ShellInfo } from "../shells";
import { progStem } from "../dock/model";

export interface PickerTarget {
  x: number;
  y: number;
  tabsetId: string;
  split?: "right" | "below" | "three";
}
export default function ShellPicker({ target, shells, selected, resolved, hosts, onLayout, onSelect, onDefault, onHost, close }: {
  target: PickerTarget;
  shells: ShellInfo[];
  selected?: ShellInfo;
  resolved: string;
  hosts: SshHost[];
  onLayout: (split: PickerTarget["split"]) => void;
  onSelect: (sh: ShellInfo | null) => void;
  onDefault: (sh: ShellInfo) => void;
  onHost: (host: SshHost) => void;
  close: () => void;
}) {
  const T = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const preferred = selected ?? shells.find(s => s.program === resolved && !s.args.includes("-d"));
  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      el.style.left = Math.max(6, Math.min(target.x, innerWidth - el.offsetWidth - 6)) + "px";
      el.style.top = Math.max(6, Math.min(target.y + 5, innerHeight - el.offsetHeight - 6)) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener("resize", place);
    el.querySelector<HTMLButtonElement>(".preferred, .fallback")?.focus();
    return () => { observer.disconnect(); window.removeEventListener("resize", place); };
  }, [target.x, target.y]);
  return (
    <div className="shell-picker" ref={ref} role="dialog" aria-label={T.newTerminalPick}
      onMouseDown={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key === "Escape") { e.stopPropagation(); close(); }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const rows = Array.from(ref.current!.querySelectorAll<HTMLButtonElement>(".shell-choice"));
        const next = rows.indexOf(e.target as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
        rows[(next + rows.length) % rows.length]?.focus();
      }}>
      <div className="picker-title">
        <strong>{target.split ? T.sTut2Title : T.newTerminal}</strong>
        {target.split === "three" && <small>+2 {T.cTerminals}</small>}
        <span title={T.defaultShell}><FiStar />{preferred?.name || progStem(resolved) || T.sSystemDefault}</span>
        <button className="icon-btn" title={T.cClose} onClick={close}><FiX /></button>
      </div>
      <div className="picker-layout" role="group" aria-label={T.sTut2Title}>
        {([[undefined, T.paneTab, FiSquare], ["right", T.paneRight, FiColumns],
          ["below", T.paneBelow, FiColumns], ["three", T.paneThree, FiLayout]] as const)
          .map(([mode, label, Icon]) =>
            <button key={label} title={label} aria-pressed={target.split === mode}
              onClick={() => onLayout(mode)}><Icon size={15} className={mode === "below" ? "rotate-90" : mode === "three" ? "-rotate-90" : ""}/>
              <span>{label}</span>
            </button>)}
      </div>
      <div className="picker-list">
        {!preferred && <button className="shell-choice fallback" onClick={() => onSelect(null)}>
          <FiTerminal />{T.defaultShell}<small>{resolved}</small>
        </button>}
        {shells.map(sh => (
          <div key={shellKey(sh)} className="picker-row">
            <button aria-label={preferred === sh ? T.defaultShell + " (" + sh.name + ")" : sh.name}
              className={'shell-choice' + (preferred === sh ? ' preferred' : '')}
              title={[sh.program, ...sh.args].join(" ")} onClick={() => onSelect(sh)}>
              {sh.args.includes("-d") ? <FiBox /> : <FiTerminal />}
              <span>{sh.name}</span><small>{sh.program}</small>
            </button>
            <button className="icon-btn" title={T.defaultShell + " · " + sh.name}
              aria-pressed={preferred === sh} onClick={() => onDefault(sh)}>
              <FiStar fill={preferred === sh ? "currentColor" : "none"} />
            </button>
          </div>
        ))}
      </div>
      {target.split !== "three" && hosts.length > 0 && <><strong className="picker-title">{T.sshHosts}</strong>
        <div className="picker-list">{hosts.map(h =>
          <button key={h.id} className="shell-choice" onClick={() => onHost(h)}>
            <FiServer /><span>{h.name}</span><small>{h.user}@{h.host}:{h.port}</small>
          </button>)}</div></>}
    </div>
  );
}
