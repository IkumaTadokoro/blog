#!/usr/bin/env python3
"""Build the self-hosted MOBO woff2 files.

The official OTFs are large, so the site ships a subset:

- ASCII, Latin-1, kana, Japanese punctuation, fullwidth forms
- every JIS X 0208 character (level 1 and level 2 kanji, plus symbol rows)
- any other character actually used in src/ or the Speaker Deck feed,
  when the source font contains it

Historical and vertical alternates (jp78, hojo, vert, …) are dropped.
They do not add characters, only extra glyphs. Pass the directory that
contains MOBO-Regular.otf and MOBO-Bold.otf.

The site maps font-weight 400 and 500 to Regular, and 600+ to Bold.
SemiBold is not shipped. Requires fontTools with brotli (pyftsubset).
"""

from __future__ import annotations

import argparse
import html
import pathlib
import sys
import urllib.request

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parents[1]
TEXT_SUFFIXES = {
    ".md",
    ".mdx",
    ".astro",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    ".cjs",
    ".css",
    ".svg",
    ".json",
    ".html",
    ".txt",
    ".yml",
    ".yaml",
}
# 500 is unused on the site, so SemiBold is not shipped.
WEIGHTS = ("Regular", "Bold")


def jisx0208() -> set[int]:
    points: set[int] = set()
    for row in range(1, 95):
        for cell in range(1, 95):
            try:
                ch = bytes([0xA0 + row, 0xA0 + cell]).decode("euc_jp")
            except UnicodeDecodeError:
                continue
            points.add(ord(ch))
    return points


def add_range(target: set[int], start: int, end: int) -> None:
    target.update(range(start, end + 1))


def site_codepoints() -> set[int]:
    found: set[int] = set()
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        if any(part in {".git", "node_modules", "dist", ".astro"} for part in path.parts):
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        found.update(ord(ch) for ch in html.unescape(text))
    try:
        request = urllib.request.Request(
            "https://speakerdeck.com/ikumatadokoro.rss",
            headers={"User-Agent": "ikuma-t.com font subset"},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            rss = response.read().decode("utf-8", "replace")
        found.update(ord(ch) for ch in html.unescape(rss))
    except Exception as exc:
        print(f"warning: speakerdeck rss skipped: {exc}", file=sys.stderr)
    return {cp for cp in found if cp >= 0x20 and not (0xD800 <= cp <= 0xDFFF)}


def required_codepoints() -> set[int]:
    required = jisx0208()
    add_range(required, 0x0020, 0x007E)
    add_range(required, 0x00A0, 0x00FF)
    add_range(required, 0x2010, 0x2027)
    add_range(required, 0x2030, 0x203E)
    add_range(required, 0x3000, 0x303F)
    add_range(required, 0x3040, 0x309F)
    add_range(required, 0x30A0, 0x30FF)
    add_range(required, 0x31F0, 0x31FF)
    add_range(required, 0xFF00, 0xFFEF)
    required |= site_codepoints()
    return required


def subset(src: pathlib.Path, dest: pathlib.Path, unicodes: list[int]) -> None:
    font = TTFont(src)
    options = Options()
    options.flavor = "woff2"
    options.layout_features = ["ccmp", "liga", "palt"]
    options.hinting = True
    options.notdef_glyph = True
    options.notdef_outline = True
    options.recommended_glyphs = True
    options.name_legacy = True
    options.name_languages = ["*"]
    options.glyph_names = False
    options.ignore_missing_unicodes = True
    subsetter = Subsetter(options=options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    font.flavor = "woff2"
    dest.parent.mkdir(parents=True, exist_ok=True)
    font.save(dest)
    font.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source",
        type=pathlib.Path,
        help="Directory containing MOBO-Regular.otf and MOBO-Bold.otf",
    )
    parser.add_argument(
        "--out",
        type=pathlib.Path,
        default=ROOT / "public" / "fonts" / "mobo",
    )
    args = parser.parse_args()

    required = required_codepoints()
    cmaps = {}
    for weight in WEIGHTS:
        font = TTFont(args.source / f"MOBO-{weight}.otf")
        cmaps[weight] = set(font.getBestCmap())
        font.close()
    shared = set.intersection(*(cmaps[weight] for weight in WEIGHTS))
    covered = sorted(required & shared)
    missing = sorted(required - shared)
    print(f"subsetting {len(covered)} characters ({len(missing)} required glyphs absent from the source)")
    for weight in WEIGHTS:
        dest = args.out / f"MOBO-{weight}.woff2"
        subset(args.source / f"MOBO-{weight}.otf", dest, covered)
        print(f"{dest.name}: {dest.stat().st_size} bytes")


if __name__ == "__main__":
    main()
