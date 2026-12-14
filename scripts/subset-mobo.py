#!/usr/bin/env python3
"""Build the self-hosted MOBO woff2 files.

The official OTFs are large, so the site ships a subset:

- ASCII, Latin-1, kana, Japanese punctuation, fullwidth forms
- every JIS X 0208 character (level 1 and level 2 kanji, plus symbol rows)
- any other character actually used in src/ or the Speaker Deck feed,
  when the source font contains it

Historical and vertical alternates (jp78, hojo, vert, …) are dropped.
They do not add characters, only extra glyphs.

The subset is then split into unicode-range chunks. Browsers download only
the chunks that contain characters on the page. Chunk 00 is the critical
slice: kana, ASCII, punctuation, and the kanji that cover almost all
running text. Later chunks hold the long tail in small groups.

Pass either:

- a directory of MOBO-Regular.otf and MOBO-Bold.otf, or
- ``--from-woff2 public/fonts/mobo`` to re-chunk the already subset woff2
  files (same glyph set, no OTF required).

The site maps font-weight 400 and 500 to Regular, and 600+ to Bold.
SemiBold is not shipped. woff2 is written by fontTools with brotli
MODE_FONT at quality 11 (the library default, which is the maximum).
Requires fontTools with brotli (pyftsubset).
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import pathlib
import re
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
# Top kanji by frequency on this site, plus the base alphabet, fit in one
# chunk that covers the homepage and the above-the-fold text of a typical
# article. Probed 2026-12: base+top800 Regular ≈ 237KB versus 1.45MB whole.
CORE_KANJI = 800
# Tail groups stay small so one rare kanji does not pull in hundreds of others.
# 100 kanji compresses to about 27KB.
TAIL_KANJI = 100
OUT = ROOT / "public" / "fonts" / "mobo"
CORE_CSS = ROOT / "src" / "widgets" / "layout" / "document" / "mobo-core.css"
MANIFEST = ROOT / "src" / "shared" / "config" / "mobo-fonts.json"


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


def iter_text_files() -> list[pathlib.Path]:
    found: list[pathlib.Path] = []
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        if any(part in {".git", "node_modules", "dist", ".astro"} for part in path.parts):
            continue
        if "public" in path.parts and "fonts" in path.parts:
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        found.append(path)
    return found


def read_text(path: pathlib.Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return ""


def site_codepoints() -> set[int]:
    found: set[int] = set()
    for path in iter_text_files():
        found.update(ord(ch) for ch in html.unescape(read_text(path)))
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


def site_frequency() -> dict[int, int]:
    counts: dict[int, int] = {}
    for path in iter_text_files():
        for ch in html.unescape(read_text(path)):
            cp = ord(ch)
            if cp < 0x20 or 0xD800 <= cp <= 0xDFFF:
                continue
            counts[cp] = counts.get(cp, 0) + 1
    return counts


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


def is_cjk(cp: int) -> bool:
    return (
        0x3400 <= cp <= 0x9FFF
        or 0xF900 <= cp <= 0xFAFF
        or 0x20000 <= cp <= 0x3FFFF
    )


def is_essential(cp: int) -> bool:
    """Characters almost every page needs, kept in the preloaded chunk."""
    if 0x0020 <= cp <= 0x007E:
        return True
    if cp == 0x00A0:
        return True
    if 0x3000 <= cp <= 0x303F or 0x3040 <= cp <= 0x30FF or 0x31F0 <= cp <= 0x31FF:
        return True
    if 0xFF00 <= cp <= 0xFFEF:
        return True
    return False


def chrome_codepoints(cmap: set[int]) -> set[int]:
    """Static UI copy that is on screen before article text."""
    roots = [
        ROOT / "src" / "pages" / "index.astro",
        ROOT / "src" / "widgets" / "layout",
        ROOT / "src" / "features" / "blog" / "ui",
    ]
    found: set[int] = set()
    for root in roots:
        paths = [root] if root.is_file() else list(root.rglob("*"))
        for path in paths:
            if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
                continue
            for ch in html.unescape(read_text(path)):
                cp = ord(ch)
                if cp in cmap:
                    found.add(cp)
    return found


def partition(cmap: set[int], freq: dict[int, int], chrome: set[int]) -> list[list[int]]:
    kanji = [cp for cp in cmap if is_cjk(cp)]
    other = [cp for cp in cmap if not is_cjk(cp)]
    ranked = sorted(kanji, key=lambda cp: (-freq.get(cp, 0), cp))
    core_kanji = set(ranked[:CORE_KANJI])
    core_kanji |= {cp for cp in chrome if is_cjk(cp)}
    core_other = [cp for cp in other if is_essential(cp) or freq.get(cp, 0) > 0 or cp in chrome]
    tail_other = [cp for cp in other if cp not in set(core_other)]
    tail_kanji = [cp for cp in ranked if cp not in core_kanji]
    chunks: list[list[int]] = [sorted(set(core_other) | core_kanji)]
    tail = sorted(tail_other) + tail_kanji
    for index in range(0, len(tail), TAIL_KANJI):
        chunks.append(tail[index : index + TAIL_KANJI])
    return chunks


def subset_to(src: pathlib.Path, dest: pathlib.Path, unicodes: list[int]) -> None:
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


def font_to_ttf(src: pathlib.Path, dest: pathlib.Path) -> set[int]:
    font = TTFont(src)
    cmap = set(font.getBestCmap())
    font.flavor = None
    dest.parent.mkdir(parents=True, exist_ok=True)
    font.save(dest)
    font.close()
    return cmap


def format_unicode_range(codepoints: list[int]) -> str:
    ordered = sorted(set(codepoints))
    if not ordered:
        return "U+0000"
    spans: list[tuple[int, int]] = []
    start = prev = ordered[0]
    for cp in ordered[1:]:
        if cp == prev + 1:
            prev = cp
            continue
        spans.append((start, prev))
        start = prev = cp
    spans.append((start, prev))
    parts: list[str] = []
    for start, end in spans:
        if start == end:
            parts.append(f"U+{start:04X}")
        else:
            parts.append(f"U+{start:04X}-{end:04X}")
    lines: list[str] = []
    buf: list[str] = []
    width = 0
    for part in parts:
        extra = len(part) + (2 if buf else 0)
        if buf and width + extra > 88:
            lines.append(", ".join(buf))
            buf = [part]
            width = len(part)
        else:
            buf.append(part)
            width += extra
    if buf:
        lines.append(", ".join(buf))
    return ",\n    ".join(lines)


def face_css(url: str, weight: int, unicodes: list[int]) -> str:
    return (
        "@font-face {\n"
        '\tfont-family: "MOBO";\n'
        f'\tsrc: url("{url}") format("woff2");\n'
        f"\tfont-weight: {weight};\n"
        "\tfont-style: normal;\n"
        "\tfont-display: swap;\n"
        f"\tunicode-range: {format_unicode_range(unicodes)};\n"
        "}\n"
    )


def digest(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:8]


def write_faces(chunks: list[list[int]], files: dict[tuple[str, int], pathlib.Path]) -> dict[str, str]:
    """Write core CSS (chunk 0) and the deferred rest stylesheet."""
    core_blocks = [
        "/* Generated by scripts/subset-mobo.py. Do not edit.",
        "   Chunk 00 is the preloaded slice (kana, ASCII, common kanji).",
        "   font-weight 400 matches Regular; the CSS font matching algorithm",
        "   maps 500 onto it. font-weight 700 matches Bold; 600 and 800 map onto it.",
        "   woff2 uses brotli quality 11. */",
        face_css(f"/fonts/mobo/{files[('Regular', 0)].name}", 400, chunks[0]),
        face_css(f"/fonts/mobo/{files[('Bold', 0)].name}", 700, chunks[0]),
    ]
    CORE_CSS.parent.mkdir(parents=True, exist_ok=True)
    CORE_CSS.write_text("\n".join(core_blocks), encoding="utf-8")

    rest_blocks = [
        "/* Generated by scripts/subset-mobo.py. Deferred unicode-range slices. */\n"
    ]
    for index, unicodes in enumerate(chunks):
        if index == 0:
            continue
        rest_blocks.append(
            face_css(files[("Regular", index)].name, 400, unicodes)
        )
        rest_blocks.append(face_css(files[("Bold", index)].name, 700, unicodes))
    rest_body = "\n".join(rest_blocks)
    rest_hash = hashlib.sha256(rest_body.encode("utf-8")).hexdigest()[:8]
    rest_path = OUT / f"mobo-rest-{rest_hash}.css"
    rest_path.write_text(rest_body, encoding="utf-8")
    manifest = {
        "regularCore": f"/fonts/mobo/{files[('Regular', 0)].name}",
        "boldCore": f"/fonts/mobo/{files[('Bold', 0)].name}",
        "restCss": f"/fonts/mobo/{rest_path.name}",
        "chunks": len(chunks),
    }
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(manifest, indent="\t") + "\n", encoding="utf-8")
    return manifest


def clean_outputs() -> None:
    for path in OUT.glob("*"):
        if path.name in {"LICENSE_OFL.txt", "ReadMe.txt"}:
            continue
        if path.suffix in {".woff2", ".css"} or path.name.startswith("mobo-"):
            path.unlink()


def verify_cmap(expected: set[int], files: list[pathlib.Path]) -> None:
    seen: set[int] = set()
    for path in files:
        font = TTFont(path)
        seen |= set(font.getBestCmap())
        font.close()
    missing = expected - seen
    extra = seen - expected
    if missing or extra:
        raise SystemExit(
            f"chunk coverage mismatch: missing {len(missing)} extra {len(extra)}"
        )


def blog_gaps(covered: set[int]) -> list[str]:
    """CJK and kana used in posts that this subset does not contain."""
    gaps: set[int] = set()
    pattern = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")
    for path in (ROOT / "src" / "data" / "blog").rglob("*"):
        if path.suffix.lower() not in {".md", ".mdx"}:
            continue
        for match in pattern.findall(html.unescape(read_text(path))):
            cp = ord(match)
            if cp not in covered:
                gaps.add(cp)
    return [f"U+{cp:04X} {chr(cp)}" for cp in sorted(gaps)]


def build_from_masters(masters: dict[str, pathlib.Path], covered: set[int]) -> None:
    freq = site_frequency()
    chrome = chrome_codepoints(covered)
    chunks = partition(covered, freq, chrome)
    print(
        f"{len(covered)} characters, {len(chunks)} chunks "
        f"(core {len(chunks[0])}, tail chunk size {TAIL_KANJI})"
    )
    stage = pathlib.Path("/tmp/font-audit/stage")
    if stage.exists():
        for child in stage.iterdir():
            child.unlink()
    else:
        stage.mkdir(parents=True)
    staged: dict[tuple[str, int], pathlib.Path] = {}
    for weight, master in masters.items():
        for index, unicodes in enumerate(chunks):
            raw = stage / f"{weight}-{index}.woff2"
            subset_to(master, raw, unicodes)
            name = f"mobo-{weight.lower()}-{index:02d}-{digest(raw)}.woff2"
            dest = stage / name
            raw.rename(dest)
            staged[(weight, index)] = dest
            print(f"{dest.name}: {dest.stat().st_size} bytes ({len(unicodes)} chars)")
    verify_cmap(covered, list(staged.values()))
    clean_outputs()
    written: dict[tuple[str, int], pathlib.Path] = {}
    for key, src in staged.items():
        dest = OUT / src.name
        dest.write_bytes(src.read_bytes())
        written[key] = dest
    manifest = write_faces(chunks, written)
    gaps = blog_gaps(covered)
    if gaps:
        print(f"warning: {len(gaps)} post kana/kanji are absent from the source font", file=sys.stderr)
        for gap in gaps[:20]:
            print(f"  {gap}", file=sys.stderr)
    else:
        print("post kana/kanji are covered by the chunks")
    core_regular = written[("Regular", 0)].stat().st_size
    core_bold = written[("Bold", 0)].stat().st_size
    total = sum(path.stat().st_size for path in written.values())
    print(
        f"core regular {core_regular} bold {core_bold} total {total} "
        f"rest {manifest['restCss']}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source",
        nargs="?",
        type=pathlib.Path,
        help="Directory containing MOBO-Regular.otf and MOBO-Bold.otf",
    )
    parser.add_argument(
        "--from-woff2",
        type=pathlib.Path,
        help="Directory of already-subset MOBO-Regular.woff2 and MOBO-Bold.woff2",
    )
    args = parser.parse_args()
    if args.from_woff2:
        masters: dict[str, pathlib.Path] = {}
        cmaps: dict[str, set[int]] = {}
        tmp = pathlib.Path("/tmp/font-audit/masters")
        tmp.mkdir(parents=True, exist_ok=True)
        for weight in WEIGHTS:
            src = args.from_woff2 / f"MOBO-{weight}.woff2"
            if not src.exists():
                raise SystemExit(f"missing {src}")
            dest = tmp / f"MOBO-{weight}.ttf"
            cmaps[weight] = font_to_ttf(src, dest)
            masters[weight] = dest
        shared = set.intersection(*(cmaps[weight] for weight in WEIGHTS))
        if shared != cmaps["Regular"] or shared != cmaps["Bold"]:
            raise SystemExit("Regular and Bold cmap differ; refusing to chunk")
        build_from_masters(masters, shared)
        return
    if args.source is None:
        raise SystemExit("pass an OTF directory or --from-woff2")

    required = required_codepoints()
    cmaps = {}
    for weight in WEIGHTS:
        font = TTFont(args.source / f"MOBO-{weight}.otf")
        cmaps[weight] = set(font.getBestCmap())
        font.close()
    shared = set.intersection(*(cmaps[weight] for weight in WEIGHTS))
    covered = set(required & shared)
    missing = sorted(required - shared)
    print(
        f"subsetting {len(covered)} characters "
        f"({len(missing)} required glyphs absent from the source)"
    )
    tmp = pathlib.Path("/tmp/font-audit/masters")
    tmp.mkdir(parents=True, exist_ok=True)
    masters = {}
    for weight in WEIGHTS:
        dest = tmp / f"MOBO-{weight}.ttf"
        subset_to_full = args.source / f"MOBO-{weight}.otf"
        # Materialise the covered subset once, then slice it the same way as woff2 input.
        font = TTFont(subset_to_full)
        options = Options()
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
        subsetter.populate(unicodes=sorted(covered))
        subsetter.subset(font)
        font.save(dest)
        font.close()
        masters[weight] = dest
    build_from_masters(masters, covered)


if __name__ == "__main__":
    main()
