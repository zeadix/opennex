[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | **हिन्दी**

# OpenNex

OpenNex में हर प्रोजेक्ट के लिए टर्मिनल पैनल, टैब और SSH सत्र एक साथ रखें। इंटरफ़ेस 9 भाषाओं में उपलब्ध है।

[डाउनलोड](https://opennex.zeadix.com/en/download/) · [गाइड](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex](https://opennex.zeadix.com/ss/en-workspace.webp)

- इतिहास और पसंदीदा कमांड में खोजें और चलाने से पहले पैरामीटर जाँचें।
- फ़ोन पर चुने हुए टर्मिनल को केवल पढ़ने के मोड में देखें और ज़रूरत पड़ने पर इनपुट की अनुमति दें।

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
