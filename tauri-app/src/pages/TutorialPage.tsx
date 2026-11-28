import type { Lang } from "../i18n";
import { useI18n } from "../i18n-context";
import { loadShortcuts, type ShortcutAction } from "../shortcuts/shortcuts";

/** 教程里提到的快捷键一律从实际绑定读取(用户可能改过/切过方案)。 */
const keyName = (b: string | undefined) => (b && b.length ? b : "—");

type TryAction = ShortcutAction | "page:remote";

/** 六步快速上手,九种语言;内容与当前界面一致(侧栏 / 右侧工具面板 /
 * 命令面板 / 十套主题)。`try` = 「试一下」按钮触发的动作。 */
const STEPS: { body: Record<Lang, string>; try?: TryAction }[] = [
  {
    body: {
      zh: "左侧栏可新建工作空间(自带一个终端),或从模板创建相同布局的副本。右键工作空间可重命名、锁定、存为模板或删除。",
      "zh-TW": "左側欄可新建工作空間(自帶一個終端),或從範本建立相同版面的副本。右鍵工作空間可重新命名、鎖定、存為範本或刪除。",
      en: "Create workspaces (each starts with one terminal) or duplicate a layout from a template in the left sidebar. Right-click a workspace to rename, lock, save as template or delete.",
      de: "Erstellen Sie Workspaces (je mit einem Terminal) oder duplizieren Sie Layouts über Vorlagen in der linken Seitenleiste. Rechtsklick: umbenennen, sperren, als Vorlage speichern, löschen.",
      fr: "Créez des espaces de travail (chacun avec un terminal) ou dupliquez une disposition depuis un modèle dans la barre latérale. Clic droit : renommer, verrouiller, enregistrer comme modèle, supprimer.",
      ja: "左側のサイドバーでワークスペースを作成(各 1 ターミナル)、またはテンプレートから複製できます。右クリックで名前変更・ロック・テンプレート保存・削除。",
      it: "Crea workspace (ognuno con un terminale) o duplica un layout da un modello nella barra laterale. Click destro: rinomina, blocca, salva come modello, elimina.",
      ko: "왼쪽 사이드바에서 워크스페이스를 만들거나(각각 터미널 1개) 템플릿으로 레이아웃을 복제하세요. 우클릭으로 이름 변경·잠금·템플릿 저장·삭제.",
      hi: "बाएँ साइडबार में वर्कस्पेस बनाएँ (प्रत्येक में एक टर्मिनल) या टेम्पलेट से लेआउट दोहराएँ। राइट-क्लिक से नाम बदलें, लॉक करें, टेम्पलेट सहेजें या हटाएँ।",
    },
    try: "toggleSidebar",
  },
  {
    body: {
      zh: "终端区内拖动标签即可分屏,+ 按钮新建终端(可选不同 Shell);布局自动补位,不留空白。",
      "zh-TW": "終端機區內拖曳標籤即可分割,+ 按鈕新建終端機(可選不同 Shell);版面自動補位,不留空白。",
      en: "Drag terminal tabs to split the area; the + button opens new terminals with any shell. Panels backfill automatically.",
      de: "Ziehen Sie Terminal-Tabs, um den Bereich zu teilen; über „+“ öffnen Sie Terminals mit beliebiger Shell. Panele füllen Lücken automatisch.",
      fr: "Faites glisser les onglets de terminal pour diviser la zone ; le bouton + ouvre de nouveaux terminaux avec le shell de votre choix. Les panneaux comblent les vides.",
      ja: "ターミナルタブをドラッグして分割。+ ボタンで任意のシェルのターミナルを追加。レイアウトは自動調整されます。",
      it: "Trascina le schede del terminale per dividere l'area; il pulsante + apre nuovi terminali con qualsiasi shell. I pannelli si ridistribuiscono da soli.",
      ko: "터미널 탭을 드래그해 영역을 분할하고, + 버튼으로 원하는 셸의 터미널을 여세요. 패널은 자동으로 자리를 채웁니다.",
      hi: "टर्मिनल टैब खींचकर विभाजित करें; + बटन से किसी भी शेल का नया टर्मिनल खुलता है। पैनल खाली जगह अपने आप भर लेते हैं।",
    },
    try: "newTerminal",
  },
  {
    body: {
      zh: "工作空间菜单保存/加载布局;视图菜单开关侧栏与右侧工具面板;远程控制提供局域网与广域网入口。",
      "zh-TW": "工作空間選單儲存/載入版面;檢視選單開關側欄與右側工具面板;遠端控制提供區網與廣域網入口。",
      en: "The Workspace menu saves/loads layouts; View toggles the sidebar and the right-hand tool panel; Remote offers LAN and WAN access.",
      de: "Das Workspace-Menü speichert/lädt Layouts; „Ansicht“ schaltet Seitenleiste und rechtes Werkzeugpanel; Remote bietet LAN- und WAN-Zugang.",
      fr: "Le menu Espace enregistre/charge les dispositions ; Affichage bascule la barre latérale et le panneau d'outils à droite ; Accès distant propose LAN et WAN.",
      ja: "ワークスペースメニューでレイアウト保存/読込、表示メニューでサイドバーと右ツールパネルの切替、リモートで LAN/WAN 接続。",
      it: "Il menu Workspace salva/carica i layout; Vista attiva barra laterale e pannello strumenti a destra; Remoto offre accesso LAN e WAN.",
      ko: "워크스페이스 메뉴는 레이아웃 저장/불러오기, 보기 메뉴는 사이드바와 오른쪽 도구 패널, 원격 제어는 LAN/WAN 접속을 제공합니다.",
      hi: "वर्कस्पेस मेनू लेआउट सहेजे/लोड करे; व्यू मेनू साइडबार और दायाँ टूल पैनल टॉगल करे; रिमोट LAN/WAN पहुँच देता है।",
    },
  },
  {
    body: {
      zh: "", // 占位,渲染时用带实际绑定的版本(见下)
      "zh-TW": "",
      en: "",
      de: "",
      fr: "",
      ja: "",
      it: "",
      ko: "",
      hi: "",
    },
    try: "commandPalette",
  },
  {
    body: {
      zh: "远程控制页展示局域网地址与二维码,手机扫码即可查看和操作终端;广域网模式通过 Cloudflare 隧道把同一页面暴露到公网。",
      "zh-TW": "遠端控制頁顯示區網位址與 QR 碼,手機掃碼即可檢視與操作終端機;廣域網模式透過 Cloudflare 隧道把同一頁面暴露到公網。",
      en: "The Remote page shows a LAN URL and a QR code — scan with your phone to view and operate the terminal; WAN mode exposes the same page via a Cloudflare tunnel.",
      de: "Die Remote-Seite zeigt LAN-Adresse und QR-Code — per Handy scannen und das Terminal bedienen; der WAN-Modus stellt dieselbe Seite über einen Cloudflare-Tunnel bereit.",
      fr: "La page Accès distant affiche une URL LAN et un QR code — scannez avec votre téléphone ; le mode WAN expose la même page via un tunnel Cloudflare.",
      ja: "リモートページに LAN アドレスと QR コードを表示。スマホで読み取ってターミナルを操作。WAN モードは Cloudflare トンネルで公開。",
      it: "La pagina Remota mostra URL LAN e codice QR — scannerizza con il telefono per controllare il terminale; la modalità WAN espone la pagina via tunnel Cloudflare.",
      ko: "원격 페이지에서 LAN 주소와 QR 코드를 표시합니다. 휴대폰으로 스캔해 터미널을 조작하세요. WAN 모드는 Cloudflare 터널로 공개합니다.",
      hi: "रिमोट पेज LAN पता और QR कोड दिखाता है — फ़ोन से स्कैन करें; WAN मोड उसी पेज को Cloudflare टनल से उजागर करता है।",
    },
    try: "page:remote",
  },
  {
    body: {
      zh: "设置窗口可录制全局快捷键、切换终端友好/经典方案、十套主题与九种语言;终端字号支持 Ctrl+滚轮实时调整。",
      "zh-TW": "設定視窗可錄製全域快速鍵、切換終端機友善/經典方案、十套主題與九種語言;終端機字號支援 Ctrl+滾輪即時調整。",
      en: "Settings records global shortcuts, switches terminal-friendly/classic schemes, ten themes and nine languages; Ctrl+wheel adjusts the terminal font size live.",
      de: "In den Einstellungen lassen sich Shortcuts aufzeichnen, zwischen Terminal-freundlich/Klassik umschalten, zehn Themes und neun Sprachen wählen; Strg+Rad ändert die Terminalschrift live.",
      fr: "Les paramètres enregistrent les raccourcis, basculent entre les modes terminal/classique, dix thèmes et neuf langues ; Ctrl+molette ajuste la taille du terminal.",
      ja: "設定でショートカットの記録、ターミナル向け/クラシック切替、10 テーマと 9 言語。Ctrl+ホイールでターミナル文字サイズを即時変更。",
      it: "Nelle impostazioni si registrano le scorciatoie, si passa tra schema terminale/classico, dieci temi e nove lingue; Ctrl+rotella regola il font del terminale.",
      ko: "설정에서 전역 단축키를 기록하고 터미널 친화/클래식 방식·10가지 테마·9개 언어로 전환할 수 있습니다. Ctrl+휠로 터미널 글자 크기 조절.",
      hi: "सेटिंग में ग्लोबल शॉर्टकट रिकॉर्ड करें, टर्मिनल-फ्रेंडली/क्लासिक योजना, दस थीम और नौ भाषाएँ चुनें; Ctrl+व्हील से टर्मिनल फ़ॉन्ट बदलें।",
    },
    try: "openSettings",
  },
];

/** 效率功能一步的正文依赖实际绑定,单独生成。 */
function productivityBody(lang: Lang, bs: Record<ShortcutAction, string>): string {
  const alt = keyName(bs.historyMenu);
  const cp = keyName(bs.commandPalette) === "—" ? "Ctrl+Shift+P" : keyName(bs.commandPalette);
  switch (lang) {
    case "zh":
      return `轻点 ${alt} 呼出指令面板;输入时自动匹配历史,Tab 补全;${cp} 打开命令面板;广播模式可同时向多个终端输入。`;
    case "zh-TW":
      return `輕點 ${alt} 呼出指令面板;輸入時自動比對歷史,Tab 補全;${cp} 開啟命令面板;廣播模式可同時向多個終端機輸入。`;
    case "de":
      return `${alt}-Tipp für den Verlauf; Auto-Vervollständigung beim Tippen (Tab); ${cp} öffnet die Befehlspalette; Broadcast tippt in viele Terminals gleichzeitig.`;
    case "fr":
      return `Touchez ${alt} pour l'historique ; saisie auto-complétée (Tab) ; ${cp} ouvre la palette ; le mode broadcast tape dans plusieurs terminaux.`;
    case "ja":
      return `${alt} 単押しで履歴パレット。入力中に履歴を自動補完(Tab)。${cp} でコマンドパレット。ブロードキャストは複数ターミナルへ同時入力。`;
    case "it":
      return `Tocca ${alt} per la cronologia; l'input corrisponde automaticamente (Tab completa); ${cp} apre la palette; il broadcast digita su più terminali.`;
    case "ko":
      return `${alt} 단독 탭으로 기록 팔레트; 입력 시 기록 자동 완성(Tab); ${cp} 명령 팔레트; 브로드캐스트로 여러 터미널에 동시 입력.`;
    case "hi":
      return `${alt} टैप से इतिहास पैलेट; टाइप करते ही इतिहास मैच (Tab पूर्ण); ${cp} कमांड पैलेट; ब्रॉडकास्ट से कई टर्मिनल में एकसाथ टाइप।`;
    default:
      return `Tap ${alt} for the history palette; type to auto-match history (Tab completes); ${cp} opens the command palette; broadcast types into many terminals at once.`;
  }
}

const TRY_LABEL: Record<Lang, string> = {
  zh: "试一下", "zh-TW": "試試看", en: "Try it", de: "Probieren", fr: "Essayer",
  ja: "試す", it: "Prova", ko: "해보기", hi: "आज़माएँ",
};

/** Help > 教程 — quick-start steps. */
export default function TutorialPage({ lang }: { lang: Lang }) {
  const T = useI18n();
  const bs = loadShortcuts();
  const titles = [T.sTut1Title, T.sTut2Title, T.sTut3Title, T.sTut4Title, T.sTut5Title, T.sTut6Title];
  const steps: { body: string; try?: TryAction }[] = STEPS.map((st, i) => ({
    body: i === 3 ? productivityBody(lang, bs) : st.body[lang],
    try: st.try,
  }));
  const runTry = (a: TryAction) => {
    if (a === "page:remote") window.dispatchEvent(new CustomEvent("opennex-open-page", { detail: "remote" }));
    else window.dispatchEvent(new CustomEvent("opennex-run-action", { detail: a }));
  };
  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-[560px]">
        <h2 className="mb-1 text-[15px] font-semibold">{T.sQuickStart}</h2>
        <p className="mb-4 text-[12px] text-[var(--text-dim)]">
          {T.sQuickStartSub}
        </p>
        <div className="space-y-3">
          {steps.map((st, i) => {
            const body = st.body;
            const title = titles[i];
            return (
              <div key={i} className="rounded-xl border border-[var(--border)] p-4">
                <div className="flex gap-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-dim)] font-mono text-[12px] font-bold text-[var(--accent)]">
                    {i + 1}
                  </div>
                  <div className="min-w-0">
                    <div className="mb-1 text-[13px] font-semibold">{title}</div>
                    <div className="text-[12px] leading-relaxed text-[var(--text-dim)]">{body}</div>
                  </div>
                </div>
                {st.try && (
                  <div className="mt-2 flex justify-end">
                    <button
                      className="rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      onClick={() => runTry(st.try!)}
                    >
                      {TRY_LABEL[lang]}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
