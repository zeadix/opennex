import {
  FiAlertCircle,
  FiArrowUpCircle,
  FiCheckCircle,
  FiDownload,
  FiExternalLink,
  FiFileText,
  FiRefreshCw,
  FiShield,
} from "react-icons/fi";
import { checkForUpdates, installTauriUpdate, releaseNotes, useUpdates } from "../updates";
import { fmt } from "../i18n";
import { useI18n } from "../i18n-context";
import "./update.css";

const DOWNLOAD_PAGE = "https://opennex.zeadix.com/download";

// The signed feed joins the Chinese and English lists with a blank line.
function feedNotes(body: string, lang: string) {
  const [zh, en] = body.trim().split(/\r?\n\s*\r?\n/);
  return releaseNotes(zh.split(/\r?\n/), en?.split(/\r?\n/) ?? [], lang);
}

export default function UpdatePage({ lang }: { lang: string }) {
  const T = useI18n();
  const { current, checking, result, error, tauri } = useUpdates();
  const busy = checking || tauri.downloading || tauri.installed;
  const available = tauri.available || (!error && !!result?.updateAvailable);
  const latest = (tauri.available ? tauri.version : result?.latest)?.replace(/^v/i, "") ?? "";
  const manifestMatches = result?.latest.replace(/^v/i, "") === latest;
  const entries =
    result && (!available || manifestMatches)
      ? releaseNotes(
          available ? result.changes : result.currentChanges,
          available ? result.changesEn : result.currentChangesEn,
          lang,
        )
      : [];
  const notes = (entries.length ? entries : tauri.available ? feedNotes(tauri.notes, lang) : [])
    .map((line) => line.trim())
    .filter(Boolean);
  const failed = !checking && !tauri.available && !!error;
  const installError = tauri.available && tauri.error;
  const showDownload = !busy && (installError || (!tauri.available && (available || tauri.unsupported)));
  const status = checking
    ? T.sChecking
    : tauri.installed
      ? T.sRestarting
      : tauri.downloading
        ? tauri.progress === 100
          ? T.sInstalling
          : tauri.progress >= 0
            ? fmt(T.sDownloadingPct, { p: tauri.progress })
            : T.sDownloading
        : failed
          ? T.sCheckFailed
          : available
            ? fmt(T.sNewFound, { v: latest })
            : result
              ? T.sUpToDate
              : T.sNotChecked;
  const Icon = busy ? FiRefreshCw : failed ? FiAlertCircle : available ? FiArrowUpCircle : FiCheckCircle;
  const link = (
    <a
      className={"update-action" + (tauri.available ? "" : " primary")}
      href={DOWNLOAD_PAGE}
      target="_blank"
      rel="noreferrer"
    >
      {T.sGoDownload}
      <FiExternalLink size={14} />
    </a>
  );

  return (
    <article className="update-page">
      <header className="update-hero">
        <img src="/app-icon.png" width={48} height={48} alt="" draggable={false} />
        <div>
          <h2>
            <span aria-hidden="true">OpenNex</span> {T.sSoftwareUpdate}
          </h2>
          <p>
            {T.currentVersion} <code>v{current ?? "—"}</code>
          </p>
        </div>
      </header>
      <div className="update-info">
        <div
          className="update-state"
          role="status"
          data-state={busy ? "busy" : failed ? "error" : available ? "new" : "ok"}
        >
          <Icon size={20} className={busy ? "animate-spin" : ""} />
          <strong>{status}</strong>
        </div>
        {tauri.downloading && (
          <progress
            aria-label={T.sDownloading}
            value={tauri.progress < 0 ? undefined : tauri.progress}
            max={100}
          />
        )}
        {(failed || installError) && (
          <p className="update-error" role="alert">
            {installError || error}
          </p>
        )}
        {!checking && tauri.unsupported && <p>{T.sUpdateFallback}</p>}
        {tauri.available && !tauri.installed && (
          <p className="update-hint">
            <FiShield size={14} />
            {T.sAutoUpdateHint}
          </p>
        )}
      </div>
      {!failed && (
        <section className="update-notes">
          <h3>
            <FiFileText size={15} />
            {!checking && available ? fmt(T.sWhatsNewV, { v: latest }) : T.sCurrentNotes}
          </h3>
          {checking ? (
            <p>{T.sLoadingRelease}</p>
          ) : !notes.length ? (
            <p>{T.sNoNotes}</p>
          ) : (
            <ul>
              {notes.map((note, index) => {
                const parts = note.match(/^(新增|修复|Add|Fix)[:：]\s*(.+)$/i);
                return (
                  <li key={index}>
                    {parts ? (
                      <span className="update-tag" data-add={/^(新增|add)$/i.test(parts[1])}>
                        {parts[1]}
                      </span>
                    ) : (
                      <i aria-hidden />
                    )}
                    <span>{parts?.[2] ?? note}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      <footer>
        <button className="update-action" disabled={busy} onClick={() => void checkForUpdates()}>
          <FiRefreshCw size={14} />
          {checking ? T.sCheckingShort : T.recheck}
        </button>
        {showDownload && link}
        {tauri.available && !busy && (
          <button className="update-action primary" onClick={() => void installTauriUpdate()}>
            <FiDownload size={15} />
            {T.sInstallUpdate}
          </button>
        )}
      </footer>
    </article>
  );
}
