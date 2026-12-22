"""Write the static site: the pages of ``web/`` with their shared parts
filled in, the overview thumbnails, and the JSON the pages read."""

from __future__ import annotations

import json
import re
import shutil
from collections import Counter
from html import escape
from pathlib import Path
from typing import Any

from . import SITE_URL, WEB_DIR

# File → navigation label, in navigation order.
PAGES = {
    "index.html": "Overview",
    "semantic-map.html": "Semantic map",
    "keyword-network.html": "Keyword network",
    "coauthor-network.html": "Co-author network",
    "dashboard.html": "Dashboard",
}
PLACEHOLDER_RE = re.compile(r"[ \t]*\{\{([a-z:-]+)\}\}")
TITLE_RE = re.compile(r"<title>(.*?)</title>", re.S)
DESCRIPTION_RE = re.compile(r'<meta name="description" content="(.*?)">', re.S)
SERIES = 8
THUMB_WIDTH, THUMB_HEIGHT = 320, 160
THUMB_NODES = 300


def write_json(path: Path, payload: Any, pretty: bool = False) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    layout: dict[str, Any] = {"indent": 2} if pretty else {"separators": (",", ":")}
    path.write_text(json.dumps(payload, ensure_ascii=False, **layout), encoding="utf-8")
    return path.stat().st_size


def public_data(data: dict[str, Any]) -> dict[str, Any]:
    """publications.json: no page shows the abstracts, and they are two
    thirds of the file every page loads."""
    return data | {
        "publications": [{k: v for k, v in p.items() if k != "abstract"} for p in data["publications"]]
    }


# --- thumbnails -------------------------------------------------------------


def _svg(shapes: list[str]) -> str:
    return (
        f'<svg class="thumb" viewBox="0 0 {THUMB_WIDTH} {THUMB_HEIGHT}" aria-hidden="true" focusable="false">'
        + "".join(shapes)
        + "</svg>"
    )


def _series(index: int | None) -> str:
    return f"s{index + 1}" if index is not None and 0 <= index < SERIES else "s0"


def _fit(points: list[tuple[float, float]], margin: float = 10) -> list[tuple[float, float]]:
    """Scale points into the thumbnail, y up, proportions kept."""
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    width, height = (max(xs) - min(xs)) or 1.0, (max(ys) - min(ys)) or 1.0
    scale = min((THUMB_WIDTH - 2 * margin) / width, (THUMB_HEIGHT - 2 * margin) / height)
    cx, cy = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    return [
        (round(THUMB_WIDTH / 2 + (x - cx) * scale, 1), round(THUMB_HEIGHT / 2 - (y - cy) * scale, 1))
        for x, y in points
    ]


def map_thumbnail(semantic: dict[str, Any] | None) -> str:
    if not semantic or not semantic["points"]:
        return ""
    points = semantic["points"]
    spots = _fit([(p[0], p[1]) for p in points])
    return _svg(
        [
            f'<circle class="{_series(p[2])}" cx="{x}" cy="{y}" r="2.6"/>'
            for (x, y), p in zip(spots, points, strict=True)
        ]
    )


def network_thumbnail(network: dict[str, Any], main_only: bool, by_type: bool) -> str:
    """The best-connected nodes (they come first) and the links among them."""
    kept = [i for i, n in enumerate(network["nodes"]) if not main_only or n[8] == 0][:THUMB_NODES]
    if not kept:
        return ""
    nodes = [network["nodes"][i] for i in kept]
    spots = dict(zip(kept, _fit([(n[3], n[4]) for n in nodes]), strict=True))
    most = max(len(n[6]) for n in nodes)
    links = [e for e in network["edges"] if e[0] in spots and e[1] in spots][:THUMB_NODES]
    path = "".join(f"M{spots[a][0]} {spots[a][1]}L{spots[b][0]} {spots[b][1]}" for a, b, _ in links)
    return _svg(
        [f'<path d="{path}"/>']
        + [
            f'<circle class="{_series(n[1] if by_type else n[2])}" cx="{spots[i][0]}" cy="{spots[i][1]}"'
            f' r="{1.8 + 5 * (len(n[6]) / most) ** 0.5:.1f}"/>'
            for i, n in reversed(list(zip(kept, nodes, strict=True)))
        ]
    )


def dashboard_thumbnail(data: dict[str, Any]) -> str:
    """Publications per year, stacked by type."""
    counts = Counter((p["year"], p["type"]) for p in data["publications"] if p["year"])
    if not counts:
        return ""
    years = range(min(y for y, _ in counts), max(y for y, _ in counts) + 1)
    top = max(sum(counts[y, t] for t in data["types"]) for y in years)
    slot = (THUMB_WIDTH - 40) / len(years)
    bars = []
    for i, year in enumerate(years):
        y = THUMB_HEIGHT - 12.0
        for series, kind in enumerate(data["types"]):
            height = counts[year, kind] / top * (THUMB_HEIGHT - 28)
            if height:
                y -= height
                bars.append(
                    f'<rect class="{_series(series)}" x="{20 + slot * (i + 0.2):.1f}" y="{y:.1f}"'
                    f' width="{slot * 0.6:.1f}" height="{height:.1f}"/>'
                )
    return _svg(bars)


# --- pages ------------------------------------------------------------------


def _nav(current: str) -> str:
    links = "\n".join(
        '        <a href="{}"{}>{}</a>'.format(page, ' aria-current="page"' if page == current else "", label)
        for page, label in PAGES.items()
    )
    return f'      <nav class="page-nav" aria-label="Visualisations">\n{links}\n      </nav>'


def _head(page: str, html: str) -> str:
    title, description = TITLE_RE.search(html), DESCRIPTION_RE.search(html)
    if not title or not description:
        raise ValueError(f"{page} has no title or description")
    base = SITE_URL.rstrip("/") + "/"
    address = base if page == "index.html" else base + page
    return "\n".join(
        [
            '  <link rel="icon" href="assets/img/favicon.svg" type="image/svg+xml">',
            '  <meta property="og:type" content="website">',
            f'  <meta property="og:title" content="{title[1]}">',
            f'  <meta property="og:description" content="{description[1]}">',
            f'  <meta property="og:url" content="{escape(address)}">',
            f'  <meta property="og:image" content="{escape(base)}assets/img/preview.png">',
            '  <meta name="twitter:card" content="summary_large_image">',
        ]
    )


def _footer(generated: str) -> str:
    return (
        '    <footer class="page-footer">\n'
        '      Data: <a href="https://eref.uni-bayreuth.de/" target="_blank" rel="noopener">'
        "ERef Bayreuth</a>, RAIS division export, updated"
        f' <time datetime="{generated}">{generated[:10]}</time> ·\n'
        '      <a href="data/report.json">build report</a>\n'
        "    </footer>"
    )


def _summary(data: dict[str, Any]) -> str:
    years = [p["year"] for p in data["publications"] if p["year"]]
    span = f" ({min(years)}–{max(years)})" if years else ""
    return f"{len(data['publications'])} RAIS publications{span}"


def render_page(page: str, html: str, parts: dict[str, str]) -> str:
    """Fill ``{{name}}`` placeholders; an unknown one is an error, so a typo
    cannot reach the site."""
    parts = parts | {"nav": _nav(page), "head": _head(page, html)}

    def fill(match: re.Match[str]) -> str:
        if match[1] not in parts:
            raise ValueError(f"{page}: unknown placeholder {match[0].strip()}")
        return parts[match[1]]

    return PLACEHOLDER_RE.sub(fill, html)


def write_site(
    out: Path,
    data: dict[str, Any],
    keywords: dict[str, Any],
    coauthors: dict[str, Any],
    semantic: dict[str, Any] | None,
    generated: str,
) -> dict[str, int]:
    """Replace ``out`` with the site; returns the size of each data file."""
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(WEB_DIR, out)
    parts = {
        "footer": _footer(generated),
        "summary": " " + _summary(data),
        "thumb:map": map_thumbnail(semantic),
        "thumb:keywords": network_thumbnail(keywords, main_only=True, by_type=False),
        "thumb:coauthors": network_thumbnail(coauthors, main_only=False, by_type=True),
        "thumb:dashboard": dashboard_thumbnail(data),
    }
    for page in PAGES:
        path = out / page
        path.write_text(render_page(page, path.read_text(encoding="utf-8"), parts), encoding="utf-8")
    files = {
        "publications": public_data(data),
        "keyword-network": keywords,
        "coauthor-network": coauthors,
    }
    if semantic is not None:
        files["semantic-map"] = {"generatedAt": generated, **semantic}
    return {name: write_json(out / "data" / f"{name}.json", payload) for name, payload in files.items()}
