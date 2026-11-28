import { useI18n } from '../i18n-context';
import { useEffect, useRef, useState } from "react";
import { FiChevronUp, FiChevronDown, FiX } from "react-icons/fi";

/** Floating search strip anchored to the pane's top-right. Fully
 * controlled by the parent (open/close); navigation callbacks call the
 * SearchAddon. `res` 由父组件从 SearchAddon 事件转发:显示命中计数
 * (2/3)或「无结果」。 */
export default function SearchBar({
  onSearch,
  onNext,
  onPrev,
  onClose,
  res,
}: {
  onSearch: (q: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  res?: { index: number; count: number } | null;
}) {
  const T = useI18n();
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const noHit = !!q && (res?.count === 0 || res?.index === -1);

  return (
    <div
      className="absolute right-3 top-2 z-30 flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-1 shadow-lg"
      onClick={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          onSearch(e.target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.shiftKey ? onPrev() : onNext();
          }
          if (e.key === "Escape") onClose();
        }}
        placeholder={T.searchPh}
        className="w-44 bg-transparent text-[12px] outline-none"
        style={{ userSelect: "text", fontFamily: "var(--mono)" }}
      />
      <span
        className={`shrink-0 text-[11px] tabular-nums ${
          noHit ? "text-[var(--danger)]" : "text-[var(--text-faint)]"
        }`}
      >
        {noHit ? T.noResults : q && res && res.count > 0 ? `${res.index + 1}/${res.count}` : ""}
      </span>
      <button className="icon-btn !p-1" title={T.uPrevious} onClick={onPrev}>
        <FiChevronUp size={13} />
      </button>
      <button className="icon-btn !p-1" title={T.uNext} onClick={onNext}>
        <FiChevronDown size={13} />
      </button>
      <button className="icon-btn !p-1" title={T.uClose} onClick={onClose}>
        <FiX size={13} />
      </button>
    </div>
  );
}
