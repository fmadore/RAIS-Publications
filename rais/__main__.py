"""Command line: ``python -m rais build``.

Steps: fetch the ERef export, normalise it, embed and project it, lay out
the two networks, and write the static site to ``dist/``.
"""

from __future__ import annotations

import argparse
import sys
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import BUILD_DIR, DIST_DIR, FEED_URL, SITE_URL
from .ep3 import fetch_feed, parse_feed
from .networks import coauthor_network, keyword_network
from .normalise import normalise
from .published import MIN_KEPT_SHARE, Published, feed_shrank, load_published
from .site import write_json, write_site

RAW_PATH = BUILD_DIR / "raw" / "eref-310022.xml"
CACHE_PATH = BUILD_DIR / "cache" / "embeddings.json"


def add_semantic(
    data: dict[str, Any],
    report: dict[str, Any],
    published: Published,
    cache_path: Path = CACHE_PATH,
    embedder_factory: Callable[[], Any] | None = None,
) -> dict[str, Any]:
    """Build the semantic map and give each publication its topic."""
    from .semantic import UNASSIGNED, Previous, build_semantic

    factory = {"embedder_factory": embedder_factory} if embedder_factory else {}
    semantic = build_semantic(data, cache_path, Previous.load(published.semantic), **factory)
    stats = semantic.pop("stats")
    for publication, point in zip(data["publications"], semantic["points"], strict=True):
        publication["cluster"] = None if point[2] == UNASSIGNED else point[2]
    data["clusters"] = semantic["clusters"]
    report["semantic"] = stats | {"clusters": [c["label"] for c in semantic["clusters"]]}
    print(
        f"  {stats['embedded']} embedded, {stats['reused']} from cache. "
        + (
            f"Topics continue from the published map; {stats['movedTopic']} publications changed topic."
            if stats["continuedFromPublished"]
            else "Topics and layout start fresh."
        )
    )
    return semantic


def build(args: argparse.Namespace, embedder_factory: Callable[[], Any] | None = None) -> int:
    started = time.time()
    fetches = args.input is None and not args.offline
    raw_path: Path = args.input or RAW_PATH
    if fetches:
        print(f"Fetching {FEED_URL} ...")
        fetch_feed(raw_path)
    if not raw_path.is_file():
        print(f"No ERef export at {raw_path}; run without --offline first.", file=sys.stderr)
        return 1
    records = parse_feed(raw_path.read_bytes())

    # A build from the live feed continues the published site; one from a
    # local file stands alone unless told otherwise.
    published = load_published(args.previous or (SITE_URL if fetches else None))
    if feed_shrank(len(records), published) and not args.allow_shrink:
        print(
            f"The export has {len(records)} records; the published site was built from {published.records}. "
            f"Refusing to publish under {MIN_KEPT_SHARE:.0%} of it: pass --allow-shrink if this is right.",
            file=sys.stderr,
        )
        return 1
    if args.fresh:
        published.semantic = None

    data = normalise(records)
    report = data.pop("report")
    print(
        f"Normalised {report['published']} publications: {report['keywords']} keywords "
        f"(from {report['rawKeywordSpellings']} spellings), {report['authors']} authors."
    )

    semantic = None
    if args.skip_embeddings:
        print("Skipping the semantic map (--skip-embeddings).")
    else:
        print("Building the semantic map (EmbeddingGemma 2, CPU float32) ...")
        semantic = add_semantic(data, report, published, args.cache, embedder_factory)

    print("Laying out the keyword and co-author networks ...")
    keywords = keyword_network(data)
    coauthors = coauthor_network(data)
    report["networks"] = {
        name: {"nodes": len(net["nodes"]), "edges": len(net["edges"]), **net["meta"]}
        for name, net in (("keywords", keywords), ("coauthors", coauthors))
    }

    generated = datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    origin = {"generatedAt": generated, "source": FEED_URL}
    sizes = write_site(args.out, origin | data, keywords, coauthors, semantic, generated)
    write_json(args.out / "data" / "report.json", origin | report | {"bytes": sizes}, pretty=True)
    print(f"Wrote {args.out} in {time.time() - started:.0f} s.")
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m rais", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="Fetch, process and write the static site.")
    b.add_argument("--out", type=Path, default=DIST_DIR, help="Output directory (default: dist/).")
    b.add_argument("--input", type=Path, help="Read this EP3 XML file instead of fetching the feed.")
    b.add_argument("--offline", action="store_true", help="Reuse the last downloaded feed in build/raw/.")
    b.add_argument(
        "--skip-embeddings",
        action="store_true",
        help="Build without the model stack (no semantic map, no topic facet).",
    )
    b.add_argument(
        "--previous",
        metavar="URL_OR_DIR",
        help="Site whose topics and map positions to continue (default: the published site when "
        "fetching the feed, none with --input or --offline).",
    )
    b.add_argument(
        "--fresh",
        action="store_true",
        help="Recompute topics and layout from scratch. This renumbers the topics that embeds refer to.",
    )
    b.add_argument(
        "--allow-shrink",
        action="store_true",
        help="Publish even if the export has far fewer records than the published site.",
    )
    b.add_argument("--cache", type=Path, default=CACHE_PATH, help="Vector cache file.")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    return build(parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
