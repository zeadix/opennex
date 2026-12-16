import type { ReactNode } from "react";

/** 统一空状态:图标 + 一句说明 + 一个主按钮(能做什么,怎么开始)。 */
export default function EmptyState({
  icon,
  text,
  actionLabel,
  onAction,
}: {
  icon?: ReactNode;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="tool-empty flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {icon && (
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-dim)] text-[var(--accent)]">
          {icon}
        </div>
      )}
      <div className="max-w-[300px] text-[12px] leading-relaxed text-[var(--text-dim)]">{text}</div>
      {actionLabel && onAction && (
        <button
          className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          onClick={onAction}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
