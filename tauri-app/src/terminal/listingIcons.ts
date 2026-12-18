import type { Entry } from "./directory";

// All glyphs use a 16-unit viewBox and only static path data. Terminal output
// is never interpreted as SVG, markup, font names or CSS.
const shapes = {
  folder: ["#eaa934", "M1 4Q1 2 3 2H6L8 4H13Q15 4 15 6V7H1ZM1 8H15V12Q15 14 13 14H3Q1 14 1 12Z"],
  file: ["#8a99ac", "M3 1H10L14 5V15H3ZM9 2V6H13ZM5 8V9.5H12V8ZM5 11V12.5H10V11Z"],
  code: ["#438bee", "M5 3L6.5 4.5 3 8 6.5 11.5 5 13 0 8ZM11 3L16 8 11 13 9.5 11.5 13 8 9.5 4.5ZM8.5 1H10L7.5 15H6Z"],
  python: ["#488bd6", "M3 5V3Q3 1 7 1H9Q12 1 12 3V7H6Q3 7 3 11H2Q0 11 0 8T2 5H8V4H3ZM6 2V3H7V2Z", "M13 11V13Q13 15 9 15H7Q4 15 4 13V9H10Q13 9 13 5H14Q16 5 16 8T14 11H8V12H13ZM9 13V14H10V13Z"],
  image: ["#38ad85", "M1 2H15V14H1ZM3 4V11L7 7 11 11 13 9V4ZM10 5A1.4 1.4 0 1 0 10.01 5Z"],
  archive: ["#c380e9", "M2 1H14V15H2ZM6 1V3H8V1ZM8 3V5H10V3ZM6 5V7H8V5ZM8 7V9H10V7ZM6 10V13H10V10Z"],
  config: ["#20a6b6", "M6 1V3Q4 3 4 5V6L3 8 4 10V11Q4 13 6 13V15Q2 15 2 11V10L0 8 2 6V5Q2 1 6 1ZM10 1Q14 1 14 5V6L16 8 14 10V11Q14 15 10 15V13Q12 13 12 11V10L13 8 12 6V5Q12 3 10 3Z"],
  terminal: ["#3eaf70", "M1 3L2.5 1.5 9 8 2.5 14.5 1 13 6 8ZM8 12H15V14H8Z"],
  media: ["#d16ab4", "M3 1L15 8 3 15Z"],
  pdf: ["#e55751", "M2 1H10L14 5V15H2ZM4 5V13H6V10H9Q12 10 12 7.5T9 5ZM6 6.5H9V8.5H6Z"],
  markdown: ["#649ad7", "M0 3H2L5 7 8 3H10V13H8V7L5 11 2 7V13H0ZM12 3H14V9H16L13 13 10 9H12Z"],
} as const;

function kind(entry: Entry): keyof typeof shapes {
  if (entry.folder) return "folder";
  const n = entry.name.toLowerCase();
  if (/\.(py|pyw|pyi|ipynb)$/.test(n)) return "python";
  if (/\.(jpg|jpeg|webp|bmp|gif|png|svg|ico|avif|heic|tiff?)$/.test(n)) return "image";
  if (/\.(7z|rar|tar|gz|bz2|xz|zip|tgz|zst|deb|rpm|dmg|iso)$/.test(n)) return "archive";
  if (/\.(mp[34]|ogg|avi|mov|mkv|flac|webm|wav|m4a)$/.test(n)) return "media";
  if (/\.(md|mdx|markdown)$/.test(n)) return "markdown";
  if (n.endsWith(".pdf")) return "pdf";
  if (/\.(sh|bash|zsh|fish|ps1|bat|cmd|exe|appimage)$/.test(n)) return "terminal";
  if (/\.(jsonc?|toml|ya?ml|ini|lock|conf|env|config|gitignore|xml)$/.test(n) || n === "makefile") return "config";
  if (/\.(jsx?|tsx?|mjs|cjs|rs|go|java|kt|dart|c|cpp|h|hpp|cs|swift|lua|rb|php|css|html?|vue|svelte|sql)$/.test(n)) return "code";
  return "file";
}

export function iconFor(entry: Entry, mono: boolean) {
  const type = kind(entry);
  const [color, ...parts] = shapes[type];
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.dataset.kind = type;
  icon.style.position = "absolute";
  parts.forEach((d,i) => {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill-rule", "evenodd");
    path.setAttribute("fill", mono ? "var(--term-foreground)" : i ? "#eaa934" : color);
    path.setAttribute("d", d);
    icon.append(path);
  });
  return icon;
}
