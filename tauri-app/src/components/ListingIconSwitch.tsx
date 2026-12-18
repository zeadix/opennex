import { FiFolder } from "react-icons/fi";
import { listingIconsEnabled, type FileView, type Settings } from "../settings";

export default function ListingIconSwitch({ view, onSettings, label, quick }: {
  view: FileView;
  onSettings: (patch: Partial<Settings>) => void;
  label: string;
  quick?: boolean;
}) {
  function toggle(enabled: boolean) {
    const fileView = { ...view, iconsEnabled: enabled };
    if (enabled && !view.fileIcons && !view.folderIcons) {
      fileView.fileIcons = fileView.folderIcons = true;
    }
    onSettings({ fileView });
  }
  return (
    <label className={quick ? "tool-row" : "flex cursor-pointer items-center justify-between gap-3 text-[12px]"}>
      {quick && <FiFolder size={15} />}
      <span>{label}</span>
      <input type="checkbox" className={quick ? "switch shrink-0" : undefined} checked={listingIconsEnabled(view)}
        onChange={e => toggle(e.target.checked)} />
    </label>
  );
}
