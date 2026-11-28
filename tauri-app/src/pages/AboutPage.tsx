import type { Lang } from "../i18n";
import { useI18n } from "../i18n-context";
import { releaseNotes, useUpdates } from "../updates";
import ReleaseNotes from "../components/ReleaseNotes";

export default function AboutPage({ lang, embedded = false }: { lang: Lang; embedded?: boolean }) {
  const T = useI18n();
  const { current, result, checking, error } = useUpdates();
  const version = current ?? "—";
  return (
    <div className={embedded ? "min-w-0" : "h-full overflow-y-auto p-3"}>
      <div className="w-full min-w-0">
        <div className="mb-5 flex items-center gap-3">
          <img src="/app-icon.png" alt="OpenNex" className="h-12 w-12 rounded-xl" draggable={false} />
          <div className="min-w-0">
            <div className="text-[18px] font-bold">OpenNex</div>
            <div className="font-mono text-[11px] text-[var(--text-faint)]">v{version}</div>
          </div>
        </div>
        <p className="mb-4 text-[12.5px] leading-relaxed text-[var(--text-dim)]">
          {T.sAboutIntro}
        </p>
        <section className="border-t border-[var(--border-soft)] pt-4">
          <h3 className="mb-2 text-[12px] font-semibold text-[var(--text-dim)]">
            {T.sCurrentNotes}
          </h3>
          {result ? (
            <ReleaseNotes
              lang={lang}
              notes={releaseNotes(result.currentChanges, result.currentChangesEn, lang)}
            />
          ) : (
            <p className="text-[12px] text-[var(--text-dim)]">
              {checking ? T.sLoadingInfo
                : error ? T.sNotesError
                : T.sNoNotes}
            </p>
          )}
        </section>
        <section className="mt-4 border-t border-[var(--border-soft)] pt-4 text-[12px] leading-relaxed">
          <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            <div className="min-w-0">
              <span className="text-[var(--text-faint)]">{T.sAuthor}: </span>
              KunPeng.Wang
              {/* 邮箱独立成行且不折行:不再在词中间断开。 */}
              <div>
                <a className="text-[var(--accent)] hover:underline" href="mailto:msr.rsm@qq.com">msr.rsm@qq.com</a>
              </div>
            </div>
            <div>
              <span className="text-[var(--text-faint)]">{T.sLicense}: </span>
              MIT
            </div>
            <div className="sm:col-span-2">
              <span className="text-[var(--text-faint)]">{T.sHome}: </span>
              <a className="text-[var(--accent)] hover:underline" href="https://opennex.zeadix.com" rel="noreferrer" target="_blank">opennex.zeadix.com</a>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[var(--text-faint)]">{T.sSource}: </span>
              <a className="text-[var(--accent)] hover:underline" href="https://github.com/zeadix/opennex" rel="noreferrer" target="_blank">github.com/zeadix/opennex</a>
            </div>
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-faint)]">
            © 2026 KunPeng.Wang · OpenNex · MIT License
          </div>
        </section>
      </div>
    </div>
  );
}
