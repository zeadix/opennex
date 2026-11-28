import { Component, type ReactNode } from "react";
import { loadLang, type Lang } from "./i18n";

const STR = {
  zh: {
    title: "界面出了点问题",
    body: "界面渲染时发生错误,但终端会话仍在后台运行。",
    retry: "重试",
    reload: "重新加载界面",
  },
  "zh-TW": {
    title: "介面出了點問題",
    body: "介面渲染時發生錯誤,但終端會話仍在後台執行。",
    retry: "重試",
    reload: "重新載入介面",
  },
  en: {
    title: "Something went wrong",
    body: "The interface hit a rendering error. Your terminal sessions are still running in the background.",
    retry: "Retry",
    reload: "Reload interface",
  },
} as const;
const msg = (lang: Lang) => (lang === "zh" ? STR.zh : lang === "zh-TW" ? STR["zh-TW"] : STR.en);

interface State { error: Error | null }

/** 全局错误边界:渲染崩溃时给出「重试 / 重新加载」而不是整窗白屏。
 * 终端 PTY 在后端存活,重载后布局照常恢复会话。 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    const T = msg(loadLang());
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg)] p-6">
        <div className="w-[420px] rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-[var(--shadow-lift)]">
          <div className="mb-1 text-[15px] font-semibold text-[var(--danger)]">{T.title}</div>
          <p className="mb-3 text-[12px] leading-relaxed text-[var(--text-dim)]">{T.body}</p>
          <details className="mb-4 min-w-0">
            <summary className="cursor-pointer text-[11px] text-[var(--text-faint)]">
              {this.state.error.message || "Unknown error"}
            </summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-[var(--bg)] p-2 font-mono text-[10.5px] leading-relaxed text-[var(--text-faint)]">
              {this.state.error.stack ?? ""}
            </pre>
          </details>
          <div className="flex justify-end gap-2">
            <button
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[12px] text-[var(--text-dim)] hover:bg-[var(--bg-hover)]"
              onClick={() => this.setState({ error: null })}
            >
              {T.retry}
            </button>
            <button
              className="rounded-md bg-[var(--text)] px-3 py-1.5 text-[12px] font-semibold text-[var(--bg)] hover:opacity-90"
              onClick={() => location.reload()}
            >
              {T.reload}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
