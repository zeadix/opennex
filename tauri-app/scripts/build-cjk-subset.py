#!/usr/bin/env python3
"""Regenerate src/assets/fonts/opennex-cjk.woff2 (the CJK fallback bundled with
the terminal) from the upstream Maple Mono NF CN release.

Why this font: JetBrains Mono (the primary terminal font) has a 0.6em advance,
so two cells are 1.2em, while the CJK glyphs of every system fallback font are
1em wide. Maple Mono is the matching companion: Latin 600/1000 (identical to
JBM), CJK 1200/1000 — exactly two cells, so Chinese text sits flush in the grid
on every OS with the same glyphs.

Usage:
    curl -LO https://github.com/subframe7536/maple-font/releases/download/v7.9/MapleMono-NF-CN.zip
    unzip MapleMono-NF-CN.zip MapleMono-NF-CN-{Regular,Light,Medium}.ttf LICENSE.txt
    pip install fonttools brotli
    python3 scripts/build-cjk-subset.py MapleMono-NF-CN-Regular.ttf \
        src/assets/fonts/opennex-cjk.woff2 src/assets/fonts/LICENSE-MapleMono.txt LICENSE.txt

For Light and Medium, use the corresponding TTF and output paths
src/assets/fonts/opennex-cjk-light.woff2 and opennex-cjk-medium.woff2.

License: SIL Open Font License 1.1 — subsetting is a "Modified Version"; the
family is renamed to OpenNex CJK and the license text must ship with the font.
"""
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

UPM = 1000


def gb2312_hanzi():
    """All hanzi of GB2312 (72 rows x 94 columns, level 1 + 2)."""
    out = set()
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                ch = bytes((hi, lo)).decode("gb2312")
            except UnicodeDecodeError:
                continue
            if 0x4E00 <= ord(ch) <= 0x9FFF:
                out.add(ord(ch))
    return out


# Non-ideograph ranges worth carrying: punctuation, arrows, math, technical
# symbols (⌘ ⌥), enclosed alphanumerics (①②), box drawing / block elements
# (used when the DOM renderer is the fallback), geometric shapes, misc symbols,
# dingbats (✓ ★), Kangxi radicals, CJK punctuation, kana, bopomofo, enclosed
# CJK, CJK compatibility forms, fullwidth forms.
RANGES = [
    (0x2010, 0x206F), (0x2070, 0x209F), (0x20A0, 0x20CF), (0x2100, 0x218F),
    (0x2190, 0x22FF), (0x2300, 0x23FF), (0x2460, 0x24FF), (0x2500, 0x27BF),
    (0x27C0, 0x27EF), (0x2E80, 0x2FDF), (0x3000, 0x312F), (0x3200, 0x33FF),
    (0xFE30, 0xFE4F), (0xFF00, 0xFFEF),
]


def main(src: str, dst: str, license_out: str, license_in: str) -> None:
    font = TTFont(src)
    assert font["head"].unitsPerEm == UPM, "upstream metrics changed"
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    want = gb2312_hanzi()
    for lo, hi in RANGES:
        want.update(range(lo, hi + 1))
    keep = sorted(cp for cp in want if cp in cmap)
    # Every carried glyph must be either one cell (Latin/symbol) or exactly two;
    # the only exceptions are the zero-width combining kana voiced marks.
    combining = {0x3099, 0x309A}
    bad = [cp for cp in keep if hmtx[cmap[cp]][0] not in (600, 1200)
           and not (cp in combining and hmtx[cmap[cp]][0] == 0)]
    assert not bad, f"unexpected advances: {[hex(c) for c in bad[:8]]}"
    hanzi = sum(1 for cp in keep if 0x4E00 <= cp <= 0x9FFF)
    print(f"keeping {len(keep)} code points ({hanzi} hanzi)")

    opts = subset.Options()
    opts.layout_features = []  # glyphs are drawn one cell at a time
    opts.hinting = False
    opts.name_IDs = ["0", "1", "2", "3", "4", "5", "6", "13", "14", "16", "17"]
    opts.name_languages = ["en"]
    opts.notdef_outline = True
    opts.recalc_average_width = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=keep)
    sub.subset(font)

    names = font["name"]
    style = {300: "Light", 400: "Regular", 500: "Medium"}[font["OS/2"].usWeightClass]
    renamed = {1: "OpenNex CJK", 2: style, 3: f"OpenNexCJK-{style}",
               4: f"OpenNex CJK {style}", 6: f"OpenNexCJK-{style}",
               16: "OpenNex CJK", 17: style}
    names.names = [n for n in names.names if n.nameID not in renamed or n.platformID != 3]
    for nid, value in renamed.items():
        names.setName(value, nid, 3, 1, 0x409)
        names.setName(value, nid, 1, 0, 0)
    font.flavor = "woff2"
    font.save(dst)
    with open(license_in, "rb") as f, open(license_out, "wb") as g:
        g.write(f.read())
    print("wrote", dst)


if __name__ == "__main__":
    main(*sys.argv[1:5])
