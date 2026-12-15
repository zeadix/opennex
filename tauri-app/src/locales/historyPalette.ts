import type { Lang } from "../i18n";

const zh = {
  hpAll: "全部指令", hpStarred: "全部收藏", hpSearch: "搜索历史与收藏…",
  hpInsert: "填入", hpNote: "只填入，不执行", hpStar: "保存到收藏夹",
  hpOffline: "目标终端不可用，请重新选择终端", hpUnsafe: "指令包含换行或控制字符，仅可复制",
  hpSaveError: "未能保存更改，请重试", hpLoadError: "读取历史失败", hpCopyError: "复制失败",
  hpDuplicate: "收藏夹名称已存在", hpSelect: "选择", hpEmpty: "收藏夹为空，可将历史指令拖到这里",
};

export const historyMessages: Record<Lang, typeof zh> = {
  zh,
  "zh-TW": {
    hpAll: "全部指令", hpStarred: "全部收藏", hpSearch: "搜尋歷史與收藏…",
    hpInsert: "填入", hpNote: "僅填入，不執行", hpStar: "儲存到收藏夾",
    hpOffline: "目標終端機無法使用，請重新選擇", hpUnsafe: "指令含換行或控制字元，只能複製",
    hpSaveError: "無法儲存變更，請重試", hpLoadError: "無法讀取歷史", hpCopyError: "複製失敗",
    hpDuplicate: "收藏夾名稱已存在", hpSelect: "選擇", hpEmpty: "收藏夾為空，可將歷史指令拖到這裡",
  },
  en: {
    hpAll: "All commands", hpStarred: "All favorites", hpSearch: "Search history and favorites…",
    hpInsert: "Insert", hpNote: "Insert without running", hpStar: "Save to folder",
    hpOffline: "Target unavailable. Select a terminal again.", hpUnsafe: "Contains a line break or control character. Copy only.",
    hpSaveError: "Could not save changes. Try again.", hpLoadError: "Could not load history", hpCopyError: "Copy failed",
    hpDuplicate: "Folder name already in use", hpSelect: "Select", hpEmpty: "Drag a command from history into this folder",
  },
  de: {
    hpAll: "Alle Befehle", hpStarred: "Alle Favoriten", hpSearch: "Verlauf und Favoriten durchsuchen…",
    hpInsert: "Einfügen", hpNote: "Ohne Ausführen einfügen", hpStar: "Im Ordner speichern",
    hpOffline: "Ziel nicht verfügbar. Terminal erneut auswählen.", hpUnsafe: "Zeilenumbruch oder Steuerzeichen enthalten. Nur Kopieren möglich.",
    hpSaveError: "Speichern fehlgeschlagen. Erneut versuchen.", hpLoadError: "Verlauf nicht verfügbar", hpCopyError: "Kopieren fehlgeschlagen",
    hpDuplicate: "Ordnername bereits vergeben", hpSelect: "Auswählen", hpEmpty: "Einen Befehl aus dem Verlauf in diesen Ordner ziehen",
  },
  fr: {
    hpAll: "Toutes les commandes", hpStarred: "Tous les favoris", hpSearch: "Rechercher dans l’historique et les favoris…",
    hpInsert: "Insérer", hpNote: "Insérer sans exécuter", hpStar: "Ajouter au dossier",
    hpOffline: "Cible indisponible. Sélectionnez un terminal.", hpUnsafe: "Saut de ligne ou caractère de contrôle. Copie uniquement.",
    hpSaveError: "Échec de l’enregistrement. Réessayez.", hpLoadError: "Historique indisponible", hpCopyError: "Échec de la copie",
    hpDuplicate: "Ce nom de dossier existe déjà", hpSelect: "Choisir", hpEmpty: "Glissez une commande de l’historique dans ce dossier",
  },
  ja: {
    hpAll: "すべてのコマンド", hpStarred: "お気に入り", hpSearch: "履歴とお気に入りを検索…",
    hpInsert: "挿入", hpNote: "実行せずに挿入", hpStar: "フォルダに保存",
    hpOffline: "対象の端末を選び直してください", hpUnsafe: "改行または制御文字を含むためコピーのみ可能です",
    hpSaveError: "保存できませんでした。再試行してください", hpLoadError: "履歴を読み込めません", hpCopyError: "コピーできません",
    hpDuplicate: "このフォルダ名は使用中です", hpSelect: "選択", hpEmpty: "履歴からコマンドをドラッグしてください",
  },
  it: {
    hpAll: "Tutti i comandi", hpStarred: "Tutti i preferiti", hpSearch: "Cerca nella cronologia e nei preferiti…",
    hpInsert: "Inserisci", hpNote: "Inserisci senza eseguire", hpStar: "Salva nella cartella",
    hpOffline: "Destinazione non disponibile. Seleziona un terminale.", hpUnsafe: "A capo o carattere di controllo. Solo copia.",
    hpSaveError: "Salvataggio non riuscito. Riprova.", hpLoadError: "Cronologia non disponibile", hpCopyError: "Copia non riuscita",
    hpDuplicate: "Nome già utilizzato", hpSelect: "Seleziona", hpEmpty: "Trascina un comando dalla cronologia nella cartella",
  },
  ko: {
    hpAll: "모든 명령", hpStarred: "모든 즐겨찾기", hpSearch: "기록 및 즐겨찾기 검색…",
    hpInsert: "삽입", hpNote: "실행하지 않고 삽입", hpStar: "폴더에 저장",
    hpOffline: "대상 터미널을 다시 선택하세요", hpUnsafe: "줄 바꿈 또는 제어 문자가 있어 복사만 가능합니다",
    hpSaveError: "저장할 수 없습니다. 다시 시도하세요", hpLoadError: "기록을 불러올 수 없습니다", hpCopyError: "복사 실패",
    hpDuplicate: "이미 사용 중인 폴더 이름입니다", hpSelect: "선택", hpEmpty: "기록에서 이 폴더로 명령을 드래그하세요",
  },
  hi: {
    hpAll: "सभी कमांड", hpStarred: "सभी पसंदीदा", hpSearch: "इतिहास और पसंदीदा में खोजें…",
    hpInsert: "डालें", hpNote: "बिना चलाए डालें", hpStar: "फ़ोल्डर में सहेजें",
    hpOffline: "लक्ष्य उपलब्ध नहीं है। टर्मिनल फिर से चुनें।", hpUnsafe: "नई पंक्ति या नियंत्रण वर्ण है। केवल कॉपी करें।",
    hpSaveError: "बदलाव सहेजे नहीं गए। फिर से प्रयास करें।", hpLoadError: "इतिहास लोड नहीं हुआ", hpCopyError: "कॉपी नहीं हुआ",
    hpDuplicate: "फ़ोल्डर का नाम पहले से मौजूद है", hpSelect: "चुनें", hpEmpty: "इतिहास से कमांड इस फ़ोल्डर में खींचें",
  },
};
