// Parse only a simple, single-directory command. Never execute or expand shell
// expressions to guess which directory a block of output came from.
export function listingDirectory(input: string, shell: string): string | undefined {
  const line = input.trim();
  const command = /^(?:\/(?:usr\/)?bin\/)?(ls|ll|la|lsd|eza|exa|dir|gci|get-childitem)(?:\s+|$)/i.exec(line);
  if (!command || line.length > 4096 || /[\x00-\x1f\x7f]/.test(line)) return;
  const cmd = /^cmd(?:\.exe)?$/i.test(shell);
  const ps = /^(?:powershell|pwsh)(?:\.exe)?$/i.test(shell);
  const args: string[] = [];
  let word = "", quote = "";
  for (let i = command[0].length; i < line.length; i++) {
    const c = line[i];
    if (c === quote) {
      if (ps && line[i+1] === quote) { word += c; i++; }
      else quote = "";
    } else if (!quote && (c === '"' || c === "'" && !cmd)) {
      quote = c;
    } else if (!quote && c === " ") {
      if (word) args.push(word);
      word = "";
    } else if (!quote && /[;&|<>()]/.test(c) || quote !== "'" && /[$\x60]/.test(c)) {
      return;
    } else if (!cmd && !ps && !quote && c === "\\" && line[i+1] === " ") {
      word += " ";
      i++;
    } else word += c;
  }
  if (quote) return;
  if (word) args.push(word);
  let directory: string | undefined, literal = false;
  for (const arg of args) {
    if (!literal && arg === "--") { literal = true; continue; }
    if (!literal && (arg.startsWith("-") || cmd && /^\/[a-z-]/i.test(arg))) {
      if ((!ps && /^-[a-z]*R[a-z]*$/.test(arg)) || /^(--recursive|-recurse|\/s)$/i.test(arg)) return;
      continue;
    }
    if (directory !== undefined || /[%!]/.test(arg) && cmd) return;
    directory = arg;
  }
  if (!directory) return ".";
  if (/[*?]/.test(directory)) {
    const base = directory.slice(0, Math.max(directory.lastIndexOf("/"), directory.lastIndexOf("\\")) + 1);
    return /[*?]/.test(base) ? undefined : base || ".";
  }
  return directory;
}

export interface Listing {
  directory: string;
  entries: [string, boolean][];
}

export type Entry = { name: string; folder: boolean; target: string };
export type Match = Entry & { index: number; length: number };

export function indexListing(listing: Listing) {
  const sep = /^[a-z]:\\/i.test(listing.directory) ? "\\" : "/";
  const prefix = listing.directory.replace(/[\\/]$/, "") + sep;
  const names = new Map<string, Entry>();
  for (const [name, folder] of listing.entries) {
    names.set(name, { name, folder, target: prefix + name });
  }
  names.set(".", { name: ".", folder: true, target: listing.directory });
  names.set("..", { name: "..", folder: true, target: prefix + ".." });
  return names;
}

// Find complete filenames (including embedded spaces), never substrings of
// unrelated words. ls -F indicators and shell quotes are not part of the path.
function entryAt(text: string, index: number, names: Map<string, Entry>): Match | undefined {
  const limit = Math.min(text.length, index + 1024);
  for (let end = limit; end > index; end--) {
    if (end < text.length && text[end] !== " ") continue;
    let token = text.slice(index, end);
    if (token.endsWith(" ")) continue;
    const length = token.length;
    const exact = names.get(token);
    if (exact) return { ...exact, index, length };
    token = token.replace(/[/@*=|]$/, "");
    if ((token.startsWith("'") || token.startsWith('"')) && token.endsWith(token[0])) {
      token = token.slice(1, -1);
    } else token = token.replaceAll("\\ ", " ");
    const entry = names.get(token);
    if (entry) return { ...entry, index, length };
  }
}

// Long listings have a metadata prefix. Match the name at the end, keeping
// user/group, sizes, timestamps and the destination of a symlink out of it.
export function matchRow(row: string, names: Map<string, Entry>): Match[] {
  let text = row.trimEnd();
  if (!text || text.length > 8192) return [];
  const long = /^\s*(?:[bcdlps-][rwxStTs-]{9}[+@.]?\s+|[dlarhs-]{4,7}\s+\d|[0-9]{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\s+)/i.exec(text);
  if (long) {
    if (/^\s*l/.test(text)) text = text.split(" -> ")[0];
    for (const space of text.matchAll(/ +/g)) {
      const index = space.index! + space[0].length;
      if (index < long[0].length || text.length - index > 1024) continue;
      const match = entryAt(text, index, names);
      if (match && index + match.length === text.length) return [match];
    }
    return [];
  }
  const matches: Match[] = [];
  let index = text.search(/\S/);
  while (index >= 0 && index < text.length) {
    const match = entryAt(text, index, names);
    if (!match) return [];
    matches.push(match);
    index += match.length;
    while (text[index] === " ") index++;
  }
  return matches;
}
