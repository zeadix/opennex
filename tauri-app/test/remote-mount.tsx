import React from "react";
import ReactDOM from "react-dom/client";
import { I18nProvider } from "/src/i18n-context";
import RemotePage from "/src/pages/RemotePage";
import { useRemote } from "/src/pages/useRemote";
import "/src/styles.css";
import { applyTheme, loadThemeId } from "/src/theme/themes";
applyTheme(loadThemeId());
function Demo() {
  const remote = useRemote(true, 1, false);
  return (
    <RemotePage
      remote={remote}
      workspace={1}
      active
      locked={false}
      slots={[{ id: "1", name: "bash 1" }]}
      wanRequest={0}
    />
  );
}
ReactDOM.createRoot(document.getElementById("root")!).render(
  <I18nProvider lang="zh">
    <Demo />
  </I18nProvider>,
);
