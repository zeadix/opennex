[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | **हिन्दी**

# OpenNex

OpenNex में Windows, macOS और Linux पर स्थानीय टर्मिनल और SSH सत्र प्रोजेक्ट के अनुसार व्यवस्थित करें। एक ही विंडो में कोड के बदलाव, डेवलपमेंट सर्वर और टेस्ट के नतीजे देखें।

[डाउनलोड](https://opennex.zeadix.com/en/download/) · [गाइड](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex में Git, फ़ाइल सूची, सर्वर और टेस्ट के अलग-अलग पैनल](assets/readme/en-workspace.webp)

हर कार्यक्षेत्र अपने टैब और पैनल का लेआउट सहेजता है। टैब पर राइट-क्लिक करके उसी शेल और फ़ोल्डर में नया स्वतंत्र सत्र खोलें। दर्ज कमांड इतिहास की एक प्रति भी मिलती है।

## सूची से फ़ाइलें खोलें

स्थानीय टर्मिनल में `ls`, `dir` या `Get-ChildItem` चलाएँ। **Ctrl** दबाकर नाम पर माउस ले जाने से पाथ दिखता है। क्लिक करने पर फ़ाइल डिफ़ॉल्ट ऐप में और फ़ोल्डर फ़ाइल मैनेजर में खुलता है। macOS पर **⌘** भी काम करता है।

![सूची से फ़ाइलें खोलें](assets/readme/en-files.webp)

- **पाथ डालें** — फ़ाइल या फ़ोल्डर को टर्मिनल में खींचें या राइट-क्लिक मेनू से चुनें। Enter दबाने से पहले पूरा पाथ जाँचें।
- **आइकन** — त्वरित या सामान्य सेटिंग में आइकन छिपाने पर भी नाम पर क्लिक कर सकते हैं।

## Alt से कमांड खोजें

**Alt** दबाकर इतिहास और पसंदीदा में कमांड, नाम या नोट खोजें। **↑ ↓** से चुनें और **Enter** से कमांड डालें। फ़ोल्डर, आर्ग्युमेंट और होस्ट जाँचकर दोबारा **Enter** दबाएँ।

<img src="assets/readme/en-commands.webp" alt="Alt से कमांड खोजें" width="560">

## रिमोट कंट्रोल और टूल

- **रिमोट कंट्रोल** — भरोसेमंद स्थानीय नेटवर्क पर फ़ोन के ब्राउज़र से चुने हुए टर्मिनल देखें। शुरुआत में केवल देखने की अनुमति है। इनपुट की अनुमति कभी भी दें या हटाएँ।
- **AI सहायक** — टर्मिनल के संदर्भ से त्रुटियाँ समझें और सुझाई गई कमांड डालने से पहले जाँचें।
- **सेटिंग** — 9 भाषाएँ, हल्की और गहरी थीम, कस्टम फ़ॉन्ट और शॉर्टकट उपलब्ध हैं। अपडेट जाँचने के लिए संस्करण संख्या पर क्लिक करें।

## डाउनलोड और इंस्टॉल करें

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## विकास और परीक्षण

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

डेस्कटॉप रिपॉज़िटरी की रूट में कमांड चलाएँ। पहली बार ज़रूरी निर्भरताएँ अपने आप इंस्टॉल होती हैं। लॉक फ़ाइल बदलने पर `python3 run.py setup` (Windows · `py -3 run.py setup`) चलाएँ।

### सभी प्लेटफ़ॉर्म पर शुरुआत

Vite और ऐप साथ शुरू होते हैं। बाहर निकलने पर सर्वर बंद हो जाता है। विकास के लिए पोर्ट 5183 व्यस्त होने पर अगला खाली पोर्ट चुना जाता है। ब्राउज़र परीक्षण के लिए 5185 का उपयोग होता है।

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### जाँच और परीक्षण

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## लोकल बिल्ड

स्क्रिप्ट फ़्रंटएंड बिल्ड करके सिस्टम और आर्किटेक्चर के अनुसार प्रारूप चुनती है। एक प्रारूप भी चुन सकते हैं। लोकल बिल्ड में हस्ताक्षरित अपडेट नहीं बनते।

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | केवल एक्ज़ीक्यूटेबल |
| `python3 run.py package` | `py -3 run.py package` | इंस्टॉलर |

Linux पर librsvg विकास पैकेज के बिना केवल deb बनता है। AppImage के लिए निर्भरता इंस्टॉल करें।

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | इंस्टॉलर | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

आउटपुट फ़ोल्डर

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

हस्ताक्षरित रिलीज़ CI संभालता है। [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
