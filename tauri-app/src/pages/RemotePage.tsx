import ToolPanel from "../components/ToolPanel";
import { remoteText } from "../locales/remote";
import { getFocusedSlot, subscribeFocusedSlot } from "../terminal/registry";
import { useEffect, useState, useSyncExternalStore } from "react";
import QRCode from "qrcode";
import {
  FiGlobe,
  FiWifi,
  FiCopy,
  FiPlay,
  FiSquare,
  FiRefreshCw,
  FiSmartphone,
  FiCheck,
  FiEye,
  FiEyeOff,
  FiTerminal,
  FiShield,
  FiAlertCircle,
} from "react-icons/fi";
import { useLanguage, useI18n } from "../i18n-context";
import { copyToClipboard } from "../terminal/clipboard";
import type { useRemote } from "./useRemote";
import "./remote.css";

type Props = {
  remote: ReturnType<typeof useRemote>;
  workspace: number;
  locked: boolean;
  slots: { id: string; name: string }[];
  active: boolean;
  wanRequest: number;
};

export default function RemotePage({ remote, workspace, locked, slots, active, wanRequest }: Props) {
  const focused = useSyncExternalStore(subscribeFocusedSlot, getFocusedSlot);
  const T = useI18n(),
    R = remoteText(useLanguage());
  const { info, busy, change, refresh, error } = remote;
  const [wan, setWan] = useState(false);
  const [selected, select] = useState("");
  const [readonly, setReadonly] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [copied, setCopied] = useState("");
  const [qr, setQr] = useState<{ url: string; image: string }>();
  useEffect(() => {
    if (wanRequest) setWan(true);
  }, [wanRequest]);
  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);
  const running = !!info?.mode;
  const online = info?.state === "ready";
  const url = online && !busy && !error && !locked && info.workspace === workspace ? info.url : undefined;
  useEffect(() => {
    setHidden(false);
    setCopied("");
    setQr(undefined);
    if (!url) return;
    let stale = false;
    QRCode.toDataURL(url, { width: 360, margin: 4, errorCorrectionLevel: "M" })
      .then((image) => {
        if (!stale) setQr({ url, image });
      })
      .catch(() => {
        if (!stale) setQr({ url, image: "" });
      });
    return () => {
      stale = true;
    };
  }, [url]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const choice =
    (slots.some((s) => s.id === selected) || (selected === "*" && slots.length > 1) ? selected : "") ||
    slots.find((s) => s.id === String(focused))?.id ||
    slots[0]?.id ||
    "";
  const ids = slots.filter((s) => choice === "*" || s.id === choice).map((s) => s.id);
  const count = info?.connections ?? 0;
  const status = error
    ? R.unknown
    : !info
      ? T.uLoading
      : online
        ? count
          ? R.connected
          : R.waiting
        : info.state === "failed"
          ? T.uTunnelFailed
          : info.state === "offline"
            ? R.unknown
            : running
              ? T.uLoading
              : R.off;
  const noLan = info && !wan && !info.lanIp;
  const hint = readonly ? R.readHint : R.writeHint;
  const names = info?.slots?.map((id) => slots.find((s) => s.id === id)?.name ?? "#" + id).join(" · ");
  const copy = async () => {
    if (url) setCopied((await copyToClipboard(url)) ? T.uCopiedClipboard : T.hpCopyError);
  };
  return (
    <ToolPanel title={T.phoneRemote} icon={FiSmartphone} actions={<div className="tool-row ml-auto">
          <span role="status" className="remote-state" data-live={online && !error}>
            {status}
          </span>
          <button className="icon-btn" title={R.refresh} aria-label={R.refresh} disabled={busy} onClick={refresh}>
            <FiRefreshCw />
          </button>
      </div>}>
      <div className="remote-panel">
      <section className="remote-wrap">
        {error && (
          <div className="remote-warn" role="alert">
            <FiAlertCircle />
            {R[error]}
            <button onClick={refresh}>{T.uRetry}</button>
          </div>
        )}
        {!running ? (
          <>
            <fieldset>
              <legend>{R.network}</legend>
              <div className="remote-modes">
                {[false, true].map((isWan) => (
                  <button key={String(isWan)} aria-pressed={wan === isWan} onClick={() => setWan(isWan)}>
                    {isWan ? <FiGlobe /> : <FiWifi />}
                    <b>{isWan ? T.wan : T.lan}</b>
                    <small>{isWan ? R.any : R.wifi}</small>
                  </button>
                ))}
              </div>
            </fieldset>
            {noLan && (
              <div className="remote-warn" role="alert">
                {R.noLan}
              </div>
            )}
            {wan && (
              <p className="remote-desc">
                {T.uTunnelHint} {T.uTunnelFirstRun.replace(/^·\s*/, "")}
              </p>
            )}
            <label>
              {R.scope}
              <select disabled={locked || busy} value={choice} onChange={(e) => select(e.target.value)}>
                {slots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · #{s.id}
                  </option>
                ))}
                {slots.length > 1 && (
                  <option value="*">
                    {R.all} ({slots.length})
                  </option>
                )}
              </select>
            </label>
            <fieldset>
              <legend>{R.permission}</legend>
              <div className="remote-options">
                <button aria-pressed={readonly} onClick={() => setReadonly(true)}>
                  <FiEye />
                  {R.view}
                </button>
                <button aria-pressed={!readonly} onClick={() => setReadonly(false)}>
                  <FiTerminal />
                  {R.control}
                </button>
              </div>
            </fieldset>
            <div className="remote-hint">
              <FiShield />
              <span>
                {hint} {!wan && R.localHint}
              </span>
            </div>
            <button
              className="remote-primary"
              disabled={busy || !info?.port || !!noLan || !ids.length || locked || error === "unknown"}
              onClick={() => change({ wan, workspace, slots: ids, readonly })}
            >
              <FiPlay />
              {locked ? T.uWorkspaceLocked : busy ? T.uLoading : R.start}
            </button>
          </>
        ) : (
          <>
            <div className="remote-summary">
              <div>
                {info.mode === "wan" ? <FiGlobe /> : <FiWifi />}
                {info.mode === "wan" ? T.wan : T.lan} · {info.readonly ? R.view : R.control}
                <span>
                  {R.count} {count}
                </span>
              </div>
              <div>
                <FiTerminal />
                {names}
              </div>
            </div>
            {url && (
              <>
                <div className="remote-pair">
                  <strong>{R.scan}</strong>
                  <div className="remote-code">
                    {hidden ? (
                      <FiEyeOff size={32} />
                    ) : qr?.url === url ? (
                      qr.image ? (
                        <img src={qr.image} alt={info.mode === "wan" ? T.uWanQr : T.uLanQr} />
                      ) : (
                        R.open
                      )
                    ) : (
                      T.uLoading
                    )}
                  </div>
                  <button onClick={() => setHidden(!hidden)}>
                    {hidden ? <FiEye /> : <FiEyeOff />}
                    {hidden ? R.show : R.hide}
                  </button>
                </div>
                <div className="remote-url">
                  <code>{new URL(url).host}</code>
                  <button onClick={copy} title={T.uCopyAddress}>
                    {copied === T.uCopiedClipboard ? <FiCheck /> : <FiCopy />}
                    {copied || T.uCopyAddress}
                  </button>
                </div>
              </>
            )}
            {info.state === "offline" && (
              <div role="alert" className="remote-warn">
                {R.noLan}
              </div>
            )}
            {info.state === "failed" && (
              <div role="alert" className="remote-warn">
                {R.failed}
                <button
                  disabled={busy || locked || workspace !== info.workspace}
                  onClick={() =>
                    change({ wan: true, workspace, slots: info.slots ?? [], readonly: info.readonly !== false }, true)
                  }
                >
                  <FiRefreshCw />
                  {T.uRetry}
                </button>
              </div>
            )}
            {(info.state === "downloading" || info.state === "starting") && (
              <div className="remote-progress" role="status">
                {info.state === "downloading" ? T.uTunnelDownloading : T.uTunnelStarting}
                <progress value={info.progress || undefined} max={1} />
              </div>
            )}
            <button className="remote-stop" disabled={busy} onClick={() => change()}>
              <FiSquare />
              {busy ? T.uLoading : R.stop}
            </button>
            <p>{R.stopHint}</p>
          </>
        )}
      </section>
      </div>
    </ToolPanel>
  );
}
