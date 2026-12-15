import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../terminal/tauri";
export type RemoteStatus = {
  state: "idle" | "ready" | "downloading" | "starting" | "offline" | "failed";
  mode?: "lan" | "wan";
  port: number;
  lanIp?: string;
  url?: string;
  slots?: string[];
  readonly?: boolean;
  connections?: number;
  workspace?: number;
  progress?: number;
};
export type StartShare = { slots: string[]; workspace: number; readonly: boolean; wan: boolean };
export function useRemote(visible: boolean, workspace: number, locked: boolean) {
  const [info, setInfo] = useState<RemoteStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"failed" | "unknown" | null>(null);
  const seq = useRef(0),
    changing = useRef(false);
  const revoke = !!info?.mode && (locked || info.workspace !== workspace);
  const refresh = useCallback(async () => {
    if (changing.current) return;
    const n = ++seq.current;
    try {
      const data = await invoke<RemoteStatus>("remote_info");
      if (!data?.state) throw Error();
      if (n === seq.current) {
        setInfo(data);
        setError(null);
      }
    } catch {
      if (n === seq.current) setError("unknown");
    }
  }, []);
  const change = useCallback(async (args?: StartShare, restart = false) => {
    if (changing.current) return;
    changing.current = true;
    ++seq.current;
    setBusy(true);
    setError(null);
    try {
      if (!args) {
        await invoke("remote_stop");
        setInfo(undefined);
      } else {
        if (restart) {
          await invoke("remote_stop");
          setInfo(undefined);
        }
        setInfo(await invoke<RemoteStatus>("remote_start", args));
      }
    } catch {
      setError("failed");
    } finally {
      changing.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (visible || !info) void refresh();
  }, [visible, !info, refresh]);
  useEffect(() => {
    if (!revoke || busy) return;
    if (!error) {
      void change();
      return;
    }
    const timer = setTimeout(() => change(), 1500);
    return () => clearTimeout(timer);
  }, [revoke, busy, error, change]);
  useEffect(() => {
    if (!info?.mode || busy || revoke) return;
    const timer = setTimeout(refresh, info.state === "ready" ? 1800 : 900);
    return () => clearTimeout(timer);
  }, [info, revoke, busy, refresh, error]);
  return { info, busy, error, refresh, change };
}
