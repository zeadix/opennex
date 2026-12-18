[简体中文](README.md) | [English](README.en.md) | [繁體中文](README.zh-TW.md) | [Deutsch](README.de.md) | **Français** | [日本語](README.ja.md) | [Italiano](README.it.md) | [한국어](README.ko.md) | [हिन्दी](README.hi.md)

# OpenNex

OpenNex regroupe les terminaux locaux et les sessions SSH par projet sous Windows, macOS et Linux. Suivez les modifications, le serveur de développement et les tests dans une seule fenêtre.

[Télécharger](https://opennex.zeadix.com/en/download/) · [Guide](https://opennex.zeadix.com/en/docs/) · [GitHub Releases](https://github.com/zeadix/opennex/releases)

![OpenNex avec Git, fichiers, serveur et tests](assets/readme/en-workspace.webp)

Chaque espace conserve ses onglets et sa disposition. Un clic droit sur un onglet permet de le dupliquer dans une session indépendante avec le même shell, le même dossier et une copie de l’historique.

## Ouvrir des fichiers depuis le terminal

Lancez `ls`, `dir` ou `Get-ChildItem` en local. Maintenez **Ctrl** et survolez un nom pour afficher le chemin. Un clic ouvre le fichier dans son application par défaut ou le dossier dans le gestionnaire de fichiers. Sur macOS, **⌘** fonctionne aussi.

![Ouvrir des fichiers depuis le terminal](assets/readme/en-files.webp)

- **Insérer un chemin** – Déposez un fichier ou un dossier dans le terminal ou choisissez-le dans le menu contextuel. Vérifiez le chemin absolu avant de valider.
- **Icônes** – Masquez-les dans les réglages rapides ou généraux. Les noms restent cliquables.

## Retrouver une commande avec Alt

Appuyez brièvement sur **Alt** pour rechercher une commande, un nom ou une note dans l’historique et les favoris. Sélectionnez avec **↑ ↓** et insérez avec **Entrée**. Vérifiez le dossier, les arguments et l’hôte avant d’appuyer à nouveau sur **Entrée**.

<img src="assets/readme/en-commands.webp" alt="Retrouver une commande avec Alt" width="560">

## Accès à distance et outils

- **Contrôle à distance** – Consultez les terminaux choisis en lecture seule depuis un téléphone sur un réseau local de confiance. Accordez ou retirez le droit de saisie à tout moment.
- **Assistant IA** – Analysez les erreurs avec le contexte du terminal et vérifiez les commandes proposées avant insertion.
- **Personnalisation** – 9 langues, thèmes clairs et sombres, polices et raccourcis personnalisables. Cliquez sur la version pour rechercher des mises à jour.

## Téléchargement et installation

| Windows | macOS | Linux |
| --- | --- | --- |
| x64 · ARM64 | Apple Silicon | x64 · ARM64 |
| EXE · MSI (x64) · ZIP (x64) | DMG | deb · AppImage |

## Développement et tests

[Python 3.9+](https://www.python.org/) · [Node.js 22.12+](https://nodejs.org/) · npm · [Rust stable](https://www.rust-lang.org/) · [Tauri 2](https://v2.tauri.app/start/prerequisites/)

Exécutez les commandes à la racine du dépôt client. Les dépendances manquantes sont installées au premier lancement. Après modification du fichier de verrouillage, lancez `python3 run.py setup` (Windows · `py -3 run.py setup`).

### Démarrage multiplateforme

Vite et l’application démarrent ensemble. Le serveur s’arrête à la fermeture. Si le port 5183 est occupé, le serveur utilise le port libre suivant. Les tests navigateur utilisent le port 5185.

```bash
# Linux / macOS
python3 run.py dev
```

```powershell
# Windows
py -3 run.py dev
```

### Vérifications et tests

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py check` | `py -3 run.py check` | TypeScript · rustfmt · Clippy |
| `python3 run.py test` | `py -3 run.py test` | Rust + Node.js |
| `python3 run.py test ui` | `py -3 run.py test ui` | Playwright · Chromium + WebKit |
| `python3 run.py test all` | `py -3 run.py test all` | Rust + Node.js + Playwright |

## Compilation locale

Le script compile l’interface et choisit les formats selon le système et l’architecture. Un seul format peut être demandé. La compilation locale exclut les mises à jour signées.

| Linux / macOS | Windows | OpenNex |
| --- | --- | --- |
| `python3 run.py build` | `py -3 run.py build` | Exécutable seul |
| `python3 run.py package` | `py -3 run.py package` | Paquets d’installation |

Sans le paquet de développement librsvg, Linux génère uniquement un deb. Installez la dépendance pour AppImage.

Ubuntu / Debian · `sudo apt install pkg-config librsvg2-dev`

| OS | Paquets d’installation | CLI |
| --- | --- | --- |
| Linux | deb + AppImage | `python3 run.py package deb` · `python3 run.py package appimage` |
| macOS | app + DMG | `python3 run.py package dmg` |
| Windows x64 | MSI + NSIS | `py -3 run.py package msi` · `py -3 run.py package nsis` |
| Windows ARM64 | NSIS | `py -3 run.py package nsis` |

Dossier de sortie

- `tauri-app/src-tauri/target/release/opennex-tauri` (Windows · `opennex-tauri.exe`)
- `tauri-app/src-tauri/target/release/bundle/`

La CI gère les versions signées. [GitHub Actions](.github/workflows/release.yml) · [Tauri](tauri-app/src-tauri/tauri.conf.json)

[React + TypeScript](tauri-app/src/) · [Rust](tauri-app/src-tauri/src/) · [MIT](LICENSE)
