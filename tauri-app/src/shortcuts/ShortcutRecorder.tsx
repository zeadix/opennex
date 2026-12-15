import { useI18n } from "../i18n-context";
import { useEffect, useState } from "react";
import { eventToBinding } from "./shortcuts";

/** Click-to-record key capture button: click, press a combo, done.
 * 裸修饰键(如轻点 Alt)也可录制。`conflict` = 与其他动作冲突的提示文案,
 * 存在时整颗按钮标红——保存由父组件拒绝。 */
export default function ShortcutRecorder({
  binding,
  conflict,
  onChange,
}: {
  binding: string;
  conflict?: string | null;
  onChange: (binding: string) => void;
}) {
  const T = useI18n();
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (["Control", "Alt", "Meta", "Shift"].includes(e.key)) return;
      // Escape 取消录制(不改变现有绑定)。
      if (e.key === "Escape") {
        setRecording(false);

        return;
      }
      const b = eventToBinding(e);
      if (b) {
        onChange(b);

        setRecording(false);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (["Control", "Alt", "Meta", "Shift"].includes(e.key)) {
        onChange(e.key === "Control" ? "Ctrl" : e.key);
        setRecording(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", up, true);
    };
  }, [recording, onChange]);

  const shown = recording ? T.sPressKeys : binding || "—";
  return (
    <button
      data-recording={recording || undefined}
      onClick={() => setRecording(true)}
      className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
        recording
          ? "border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--accent)]"
          : conflict
            ? "border-[var(--danger)] text-[var(--danger)]"
            : "border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)]"
      }`}
      title={conflict || undefined}
    >
      {shown}
    </button>
  );
}
