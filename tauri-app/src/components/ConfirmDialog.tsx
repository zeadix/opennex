import { useI18n } from '../i18n-context';
import { useEffect, useRef } from "react";

/** 危险操作确认框(删除主机 / 收藏夹 / 工作空间,清空历史…)。
 *  调用方走 confirm.ts 的 confirm(),不必各自摆一份状态。 */
export default function ConfirmDialog({
  title,
  message,
  okText,
  cancelText,
  onOk,
  onCancel,
}: {
  title: string;
  message?: string;
  okText?: string;
  cancelText?: string;
  onOk: () => void;
  onCancel: () => void;
}) {
  const T = useI18n();
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    okRef.current?.focus();
  }, []);
  return (
    <div
      data-testid="confirm-dialog"
      className="fixed inset-0 z-[9000] flex items-center justify-center bg-black/50"
      onMouseDown={onCancel}
    >
      <div
        role="alertdialog"
        aria-label={title}
        className="animate-fade-up w-[360px] rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 shadow-[var(--shadow-lift)]"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // 只取消对话框:阻止冒泡到 App 的「Esc 关最上层浮窗」。
          e.stopPropagation();
          onCancel();
        }}
      >
        <div className="text-[13px] font-semibold">{title}</div>
        {message && (
          <div className="mt-2 text-[12px] leading-relaxed text-[var(--text-dim)]">{message}</div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-dim)] hover:bg-[var(--bg-hover)]"
            onClick={onCancel}
          >
            {cancelText ?? T.cancel}
          </button>
          <button
            ref={okRef}
            data-testid="confirm-ok"
            className="rounded-md bg-[color-mix(in_srgb,var(--danger)_22%,transparent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--danger)] hover:brightness-125"
            onClick={onOk}
          >
            {okText ?? T.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
