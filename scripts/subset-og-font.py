#!/usr/bin/env python3
"""Build the MOBO SemiBold subset used to draw OGP images (satori reads woff, not woff2).

Usage: python3 scripts/subset-og-font.py /path/to/MOBO-SemiBold.otf

Characters: ASCII, Latin-1, kana, fullwidth forms, JIS X 0208 (level 1/2 kanji and symbols),
and every character that appears in src/data (article text), when the font has it.
"""

from __future__ import annotations

import pathlib
import sys

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEST = ROOT / "src" / "shared" / "og" / "fonts" / "mobo-semibold-og.woff"


def jisx0208() -> set[int]:
    points: set[int] = set()
    for row in range(1, 95):
        for cell in range(1, 95):
            try:
                points.add(ord(bytes([0xA0 + row, 0xA0 + cell]).decode("euc_jp")))
            except UnicodeDecodeError:
                continue
    return points


def data_codepoints() -> set[int]:
    found: set[int] = set()
    for path in (ROOT / "src" / "data").rglob("*"):
        if path.is_file() and path.suffix in {".md", ".mdx"}:
            found.update(ord(ch) for ch in path.read_text(encoding="utf-8"))
    return {cp for cp in found if cp >= 0x20}


def main() -> None:
    src = pathlib.Path(sys.argv[1])
    unicodes = jisx0208() | data_codepoints() | set(range(0x20, 0x100)) | set(range(0xFF01, 0xFF5F))
    font = TTFont(src)
    options = Options()
    options.layout_features = ["kern", "palt"]
    options.hinting = False
    options.notdef_outline = True
    options.name_legacy = True
    options.ignore_missing_unicodes = True
    subsetter = Subsetter(options=options)
    subsetter.populate(unicodes=sorted(unicodes))
    subsetter.subset(font)
    font.flavor = "woff"
    DEST.parent.mkdir(parents=True, exist_ok=True)
    font.save(DEST)
    print(f"wrote {DEST} ({DEST.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
