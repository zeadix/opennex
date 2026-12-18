import ListingIconSwitch from "../components/ListingIconSwitch";
import { FiCopy, FiCrosshair, FiLayers, FiTerminal } from "react-icons/fi";
import type { Settings } from "../settings";
import { t, type Lang } from "../i18n";
import ToolPanel from "../components/ToolPanel";

const OPTIONS = [
  { key: "autoMatch", labelKey: "sOptAutoMatch", icon: FiTerminal },
  { key: "followCursor", labelKey: "sOptFollowCursor", icon: FiCrosshair },
  { key: "copyOnSelect", labelKey: "sOptCopySelect", icon: FiCopy },
] as const;

export default function QuickSettingsPage({
  settings,
  onSettings,
  lang,
}: {
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  lang: Lang;
}) {
  const T = t(lang);
  return (
    <ToolPanel title={T.quickSettings} icon={FiLayers}>
      <div className="tool-body">
        <div className="mx-auto max-w-[600px]">
          {OPTIONS.map(({ key, labelKey, icon: Icon }) => (
            <div key={key} className="tool-option">
              <label className="tool-row">
                <Icon size={15} />
                <span>{T[labelKey]}</span>
                <input
                  type="checkbox"
                  checked={settings[key]}
                  className="switch shrink-0"
                  onChange={(e) => onSettings({ [key]: e.target.checked })}
                />
              </label>
              {key === "autoMatch" && settings.autoMatch && (
                <div className="tool-row tool-sub">
                  <span>{T.sSuggestSource}</span>
                  <select
                    className="tool-select"
                    aria-label={T.sSuggestSource}
                    value={settings.suggestSource ?? "auto"}
                    onChange={(e) => onSettings({ suggestSource: e.target.value as Settings["suggestSource"] })}
                  >
                    <option value="auto">{T.sSuggestAuto}</option>
                    <option value="system">{T.sSuggestSystem}</option>
                    <option value="history">{T.sSuggestHistory}</option>
                  </select>
                </div>
              )}
            </div>
          ))}
          <div className="tool-option">
            <ListingIconSwitch view={settings.fileView} onSettings={onSettings} label={T.sListingIcons} quick />
          </div>
        </div>
      </div>
    </ToolPanel>
  );
}
