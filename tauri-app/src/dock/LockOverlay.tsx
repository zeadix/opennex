import { useI18n } from '../i18n-context';
import { useState } from "react";
import { createPortal } from "react-dom";
import { FiLock } from "react-icons/fi";

/** Full-cover unlock overlay for a locked workspace. Renders an in-pane
 * password box; errors shake + red. `mode` is "unlock" (verify against
 * stored hash) or "set" (first-time, stores the hash).
 * 视觉跟随主题 token:无独立配色、无光晕/斜纹装饰。 */
export default function LockOverlay({
  mode,
  onSubmit,
}: {
  mode: "unlock" | "set";
  onSubmit: (password: string) => Promise<boolean>;
}) {
  const T = useI18n();
  const [pwd, setPwd] = useState("");
  const [error, setError] = useState(false);
  const [shake, setShake] = useState(false);

  const fail = () => {
    setError(true);
    setShake(true);
    setTimeout(() => setShake(false), 400);
  };

  const submit = async () => {
    if (mode === "set" && pwd.length < 4) return fail();
    const ok = await onSubmit(pwd);
    if (!ok) fail();
  };

  // 全窗遮罩(portal 到 body,fixed 顶层):锁定要盖住顶栏/侧栏/所有浮窗,
  // 只盖终端区等于告诉用户这个功能是装饰。
  return createPortal(
    <div
      className="fixed inset-0 z-[8900] flex flex-col items-center justify-center gap-4 bg-[var(--bg)]/95"
      style={{ backdropFilter: "blur(2px)" }}
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]">
        <FiLock size={24} className="text-[var(--accent)]" />
      </div>
      <div className="text-[15px] font-semibold">
        {mode === "set" ? T.uSetLockPassword : T.uWorkspaceLocked}
      </div>
      <div className={`flex items-center gap-2 ${shake ? "animate-[shake_0.35s]" : ""}`}>
        <input
          autoFocus
          type="password"
          value={pwd}
          onChange={(e) => {
            setPwd(e.target.value);
            setError(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          className="w-60 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-center text-[14px] tracking-[0.4em] outline-none transition-colors focus:border-[var(--accent)]"
          style={{ userSelect: "text" }}
          placeholder="••••••"
        />
        <button
          className="rounded-md bg-[var(--text)] px-4 py-2 text-[12px] font-semibold text-[var(--bg)] transition-all hover:opacity-90"
          onClick={submit}
        >
          {mode === "set" ? T.set : T.uUnlockAction}
        </button>
      </div>
      {error && <div className="text-[12px] text-[var(--danger)]">{T.uPasswordError}</div>}
      <style>{`
        @keyframes shake { 0%,100%{transform:translateX(0)} 25%{transform:translateX(-6px)} 75%{transform:translateX(6px)} }
      `}</style>
    </div>,
    document.body,
  );
}
