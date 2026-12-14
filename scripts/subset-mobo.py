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

- a directory of ``MOBO-<Weight>.otf`` files, or
- ``--from-woff2`` a directory of monolithic ``MOBO-<Weight>.woff2`` files
  (the already subset fonts, not the chunked output).

Every weight in that directory is sliced with the same unicode-range
partition. Regular, SemiBold, and Bold are the expected names; any other
name in ``CSS_WEIGHT`` is handled the same way. A weight that is not in
the directory is not emitted, and the browser's font matching algorithm
selects the nearest shipped face.

woff2 is written by fontTools with brotli MODE_FONT at quality 11 (the
library default, which is the maximum). Requires fontTools with brotli
(pyftsubset).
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
# CSS font-weight for each MOBO face name. Discovery is by filename
# (MOBO-Regular.otf, MOBO-SemiBold.otf, MOBO-Bold.otf, …), not this list:
# a name that is absent from the source directory is skipped.
CSS_WEIGHT = {
    "Thin": 100,
    "ExtraLight": 200,
    "Light": 300,
    "Regular": 400,
    "Medium": 500,
    "SemiBold": 600,
    "Bold": 700,
    "ExtraBold": 800,
    "Black": 900,
}
SOURCE_NAME = re.compile(r"^MOBO-([A-Za-z]+)\.(otf|woff2)$")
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


def shipped_weights(files: dict[tuple[str, int], pathlib.Path]) -> list[str]:
    names = {name for name, _index in files}
    return sorted(names, key=lambda name: CSS_WEIGHT[name])


def write_faces(chunks: list[list[int]], files: dict[tuple[str, int], pathlib.Path]) -> dict[str, object]:
    """Write core CSS (chunk 0) and the deferred rest stylesheet."""
    names = shipped_weights(files)
    shipped = ", ".join(f"{name} {CSS_WEIGHT[name]}" for name in names)
    core_blocks = [
        "/* Generated by scripts/subset-mobo.py. Do not edit.",
        "   Chunk 00 is the preloaded slice (kana, ASCII, common kanji).",
        f"   Shipped faces: {shipped}.",
        "   A weight with no file uses the CSS font matching algorithm.",
        "   woff2 uses brotli quality 11. */",
    ]
    for name in names:
        core_blocks.append(
            face_css(f"/fonts/mobo/{files[(name, 0)].name}", CSS_WEIGHT[name], chunks[0])
        )
    CORE_CSS.parent.mkdir(parents=True, exist_ok=True)
    CORE_CSS.write_text("\n".join(core_blocks), encoding="utf-8")

    rest_blocks = [
        "/* Generated by scripts/subset-mobo.py. Deferred unicode-range slices. */\n"
    ]
    for index, unicodes in enumerate(chunks):
        if index == 0:
            continue
        for name in names:
            rest_blocks.append(
                face_css(files[(name, index)].name, CSS_WEIGHT[name], unicodes)
            )
    rest_body = "\n".join(rest_blocks)
    rest_hash = hashlib.sha256(rest_body.encode("utf-8")).hexdigest()[:8]
    rest_path = OUT / f"mobo-rest-{rest_hash}.css"
    rest_path.write_text(rest_body, encoding="utf-8")
    weights = [
        {
            "name": name,
            "cssWeight": CSS_WEIGHT[name],
            "core": f"/fonts/mobo/{files[(name, 0)].name}",
        }
        for name in names
    ]
    manifest: dict[str, object] = {
        "weights": weights,
        "restCss": f"/fonts/mobo/{rest_path.name}",
        "chunks": len(chunks),
    }
    # Aliases for the faces the layout preloads today. Absent when that file
    # was not in the source directory.
    for name, key in (
        ("Regular", "regularCore"),
        ("SemiBold", "semiBoldCore"),
        ("Bold", "boldCore"),
    ):
        if (name, 0) in files:
            manifest[key] = f"/fonts/mobo/{files[(name, 0)].name}"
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
    total = sum(path.stat().st_size for path in written.values())
    cores = " ".join(
        f"{name} {written[(name, 0)].stat().st_size}" for name in shipped_weights(written)
    )
    print(f"core {cores} total {total} rest {manifest['restCss']}")


def discover_sources(directory: pathlib.Path, suffix: str) -> dict[str, pathlib.Path]:
    """Map weight name to ``MOBO-<Weight>.<suffix>``. Chunk files are ignored."""
    found: dict[str, pathlib.Path] = {}
    if not directory.is_dir():
        raise SystemExit(f"not a directory: {directory}")
    for path in sorted(directory.iterdir()):
        match = SOURCE_NAME.match(path.name)
        if match is None or match.group(2) != suffix:
            continue
        weight = match.group(1)
        if weight not in CSS_WEIGHT:
            raise SystemExit(
                f"unknown MOBO weight {weight!r} in {path.name}; "
                f"expected one of {', '.join(CSS_WEIGHT)}"
            )
        found[weight] = path
    if "Regular" not in found:
        raise SystemExit(f"MOBO-Regular.{suffix} is required in {directory}")
    return dict(sorted(found.items(), key=lambda item: CSS_WEIGHT[item[0]]))


def shared_cmap(cmaps: dict[str, set[int]]) -> set[int]:
    shared = set.intersection(*(cmaps[name] for name in cmaps))
    for name, cmap in cmaps.items():
        extra = cmap - shared
        if extra:
            raise SystemExit(
                f"{name} has {len(extra)} codepoints the other weights lack; refusing to chunk"
            )
    return shared


def subset_options() -> Options:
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
    return options


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source",
        nargs="?",
        type=pathlib.Path,
        help="Directory containing MOBO-<Weight>.otf files (Regular, SemiBold, Bold, …)",
    )
    parser.add_argument(
        "--from-woff2",
        type=pathlib.Path,
        help="Directory of monolithic MOBO-<Weight>.woff2 files to re-chunk",
    )
    args = parser.parse_args()
    if args.from_woff2:
        sources = discover_sources(args.from_woff2, "woff2")
        masters: dict[str, pathlib.Path] = {}
        cmaps: dict[str, set[int]] = {}
        tmp = pathlib.Path("/tmp/font-audit/masters")
        tmp.mkdir(parents=True, exist_ok=True)
        for weight, src in sources.items():
            dest = tmp / f"MOBO-{weight}.ttf"
            cmaps[weight] = font_to_ttf(src, dest)
            masters[weight] = dest
        print("chunking " + ", ".join(sources))
        build_from_masters(masters, shared_cmap(cmaps))
        return
    if args.source is None:
        raise SystemExit("pass an OTF directory or --from-woff2")

    sources = discover_sources(args.source, "otf")
    required = required_codepoints()
    cmaps = {}
    for weight, src in sources.items():
        font = TTFont(src)
        cmaps[weight] = set(font.getBestCmap())
        font.close()
    shared = shared_cmap(cmaps)
    covered = set(required & shared)
    missing = sorted(required - shared)
    print(
        "subsetting "
        + ", ".join(sources)
        + f": {len(covered)} characters "
        + f"({len(missing)} required glyphs absent from every source)"
    )
    tmp = pathlib.Path("/tmp/font-audit/masters")
    tmp.mkdir(parents=True, exist_ok=True)
    masters = {}
    for weight, src in sources.items():
        dest = tmp / f"MOBO-{weight}.ttf"
        font = TTFont(src)
        options = subset_options()
        subsetter = Subsetter(options=options)
        subsetter.populate(unicodes=sorted(covered))
        subsetter.subset(font)
        font.save(dest)
        font.close()
        masters[weight] = dest
    build_from_masters(masters, covered)


if __name__ == "__main__":
    main()
